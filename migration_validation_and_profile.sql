-- CampusFind Incremental Migration:
-- 1) Add student_id and phone columns to public.profiles (reusing existing table)
-- 2) Sync signup metadata & auth email changes into public.profiles
-- 3) Protect profile role/id/email from unauthorized edits & validate profile fields
-- 4) Enforce database-side validation on public.items without breaking legacy rows
--
-- Run this script once in the Supabase Dashboard -> SQL Editor.

-- 1. Reuse existing public.profiles table with student_id & phone
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS student_id text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;

-- Backfill student_id for existing users from auth.users metadata when missing
UPDATE public.profiles p
SET student_id = NULLIF(BTRIM(u.raw_user_meta_data ->> 'student_id'), '')
FROM auth.users u
WHERE u.id = p.id
  AND p.student_id IS NULL
  AND NULLIF(BTRIM(u.raw_user_meta_data ->> 'student_id'), '') IS NOT NULL;

-- 2. Update handle_new_user so future signups store student_id & phone in profiles
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO public.profiles (
        id,
        full_name,
        college_email,
        student_id,
        phone,
        department,
        course
    )
    VALUES (
        NEW.id,
        COALESCE(
            NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
            'CampusFind User'
        ),
        NEW.email,
        NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'student_id'), ''),
        NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'phone'), ''),
        NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'department'), ''),
        NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'course'), '')
    )
    ON CONFLICT (id) DO UPDATE
    SET
        college_email = EXCLUDED.college_email,
        student_id = COALESCE(public.profiles.student_id, EXCLUDED.student_id);

    RETURN NEW;
END;
$function$;

-- Keep public.profiles.college_email synced after Supabase Auth email verification
CREATE OR REPLACE FUNCTION public.sync_auth_email_to_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    IF NEW.email IS DISTINCT FROM OLD.email THEN
        UPDATE public.profiles
        SET college_email = NEW.email,
            updated_at = now()
        WHERE id = NEW.id;
    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
    AFTER UPDATE OF email ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_auth_email_to_profile();

-- 3. Protect restricted profile/item/claim fields and validate profile edits
CREATE OR REPLACE FUNCTION public.protect_restricted_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_digits text;
BEGIN
    IF TG_TABLE_NAME = 'profiles' THEN
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'Account UUID cannot be modified.';
        END IF;

        IF NEW.role IS DISTINCT FROM OLD.role
           AND auth.uid() IS NOT NULL
           AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Only an administrator can change user roles.';
        END IF;

        IF NEW.college_email IS DISTINCT FROM OLD.college_email
           AND auth.uid() IS NOT NULL
           AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Email changes must go through account email verification.';
        END IF;

        NEW.full_name := BTRIM(REGEXP_REPLACE(COALESCE(NEW.full_name, ''), '\s+', ' ', 'g'));
        IF char_length(NEW.full_name) < 2 OR char_length(NEW.full_name) > 80
           OR NEW.full_name !~ '[A-Za-z]{2,}'
           OR NEW.full_name ~ '[@#$%^*~`{}|<>+=₹\\]' THEN
            RAISE EXCEPTION 'Please enter a valid full name (at least 2 letters, no random symbols).';
        END IF;

        IF NEW.student_id IS NOT NULL THEN
            NEW.student_id := NULLIF(BTRIM(NEW.student_id), '');
            IF NEW.student_id IS NOT NULL AND (
                char_length(NEW.student_id) < 2
                OR char_length(NEW.student_id) > 30
                OR NEW.student_id !~ '^[A-Za-z0-9][A-Za-z0-9/_-]*$'
            ) THEN
                RAISE EXCEPTION 'Student ID must be 2 to 30 alphanumeric characters (letters, numbers, -, _, /).';
            END IF;
        END IF;

        IF NEW.phone IS NOT NULL THEN
            NEW.phone := NULLIF(BTRIM(NEW.phone), '');
            IF NEW.phone IS NOT NULL THEN
                v_digits := REGEXP_REPLACE(NEW.phone, '\D', '', 'g');
                IF char_length(v_digits) < 10 OR char_length(v_digits) > 15
                   OR v_digits ~ '^(\d)\1+$' THEN
                    RAISE EXCEPTION 'Please enter a valid phone number (10 to 15 digits).';
                END IF;
            END IF;
        END IF;

        IF NEW.department IS NOT NULL THEN
            NEW.department := NULLIF(BTRIM(REGEXP_REPLACE(NEW.department, '\s+', ' ', 'g')), '');
            IF NEW.department IS NOT NULL AND (
                char_length(NEW.department) < 2
                OR char_length(NEW.department) > 80
                OR NEW.department !~ '[A-Za-z]{2,}'
                OR NEW.department ~ '[@#$%^*~`{}|<>+=₹\\]'
            ) THEN
                RAISE EXCEPTION 'Please enter a valid department name.';
            END IF;
        END IF;

        IF NEW.course IS NOT NULL THEN
            NEW.course := NULLIF(BTRIM(REGEXP_REPLACE(NEW.course, '\s+', ' ', 'g')), '');
            IF NEW.course IS NOT NULL AND (
                char_length(NEW.course) < 2
                OR char_length(NEW.course) > 80
                OR NEW.course !~ '[A-Za-z]{2,}'
                OR NEW.course ~ '[@#$%^*~`{}|<>+=₹\\]'
            ) THEN
                RAISE EXCEPTION 'Please enter a valid course name.';
            END IF;
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'items' THEN
        IF NEW.status IS DISTINCT FROM OLD.status
           AND auth.uid() IS NOT NULL
           AND NOT public.is_admin() THEN
            IF NOT (
                OLD.status = 'active'
                AND NEW.status = 'under_claim_review'
                AND current_setting('campusfind.allow_claim_item_review', true) = 'true'
            ) THEN
                RAISE EXCEPTION 'Only an administrator can change item status.';
            END IF;
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'claims' THEN
        IF NEW.status IS DISTINCT FROM OLD.status
           AND auth.uid() IS NOT NULL
           AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Only an administrator can change claim status.';
        END IF;

        IF (
            NEW.admin_notes IS DISTINCT FROM OLD.admin_notes
            OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
            OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
            OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        )
        AND auth.uid() IS NOT NULL
        AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Only an administrator can update review information.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

-- 4. Database-side validation trigger on public.items
-- Validates all new reports and content edits while still letting admins
-- change status (e.g. mark legacy invalid test rows as 'removed').
CREATE OR REPLACE FUNCTION public.validate_item_submission()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.item_name IS NOT DISTINCT FROM OLD.item_name
       AND NEW.category IS NOT DISTINCT FROM OLD.category
       AND NEW.description IS NOT DISTINCT FROM OLD.description
       AND NEW.brand IS NOT DISTINCT FROM OLD.brand
       AND NEW.colour IS NOT DISTINCT FROM OLD.colour
       AND NEW.location IS NOT DISTINCT FROM OLD.location
       AND NEW.item_type IS NOT DISTINCT FROM OLD.item_type
       AND NEW.event_date IS NOT DISTINCT FROM OLD.event_date
       AND NEW.approximate_time IS NOT DISTINCT FROM OLD.approximate_time THEN
        RETURN NEW;
    END IF;

    NEW.item_name := BTRIM(REGEXP_REPLACE(COALESCE(NEW.item_name, ''), '\s+', ' ', 'g'));
    NEW.description := BTRIM(REGEXP_REPLACE(COALESCE(NEW.description, ''), '\s+', ' ', 'g'));
    NEW.location := BTRIM(REGEXP_REPLACE(COALESCE(NEW.location, ''), '\s+', ' ', 'g'));
    NEW.brand := NULLIF(BTRIM(REGEXP_REPLACE(COALESCE(NEW.brand, ''), '\s+', ' ', 'g')), '');
    NEW.colour := NULLIF(BTRIM(REGEXP_REPLACE(COALESCE(NEW.colour, ''), '\s+', ' ', 'g')), '');

    IF char_length(NEW.item_name) < 2 OR char_length(NEW.item_name) > 80
       OR NEW.item_name !~ '[A-Za-z]{2,}'
       OR NEW.item_name ~ '[@#$%^*~`{}|<>+=₹\\]'
       OR NEW.item_name ~ '(.)\1{4,}' THEN
        RAISE EXCEPTION 'Item name must contain meaningful words (2-80 chars) without random symbols.';
    END IF;

    IF NEW.category NOT IN ('Electronics', 'ID Card', 'Books', 'Wallet', 'Clothing', 'Other') THEN
        RAISE EXCEPTION 'Please select a valid category.';
    END IF;

    IF NEW.item_type NOT IN ('lost', 'found') THEN
        RAISE EXCEPTION 'Invalid item type.';
    END IF;

    IF char_length(NEW.description) < 10
       OR char_length(NEW.description) > 1500
       OR NEW.description !~ '[A-Za-z]{2,}'
       OR array_length(REGEXP_SPLIT_TO_ARRAY(NEW.description, '\s+'), 1) < 2
       OR NEW.description ~ '[@#$%^*~`{}|<>+=₹\\]{2,}'
       OR NEW.description ~ '(.)\1{4,}' THEN
        RAISE EXCEPTION 'Description must be at least 10 characters with meaningful words and no random character spam.';
    END IF;

    IF NEW.brand IS NOT NULL AND (
        char_length(NEW.brand) < 2
        OR char_length(NEW.brand) > 50
        OR NEW.brand !~ '[A-Za-z]'
        OR NEW.brand ~ '[@#$%^*~`{}|<>+=₹\\]'
        OR NEW.brand ~ '(.)\1{4,}'
    ) THEN
        RAISE EXCEPTION 'Brand must be a valid name without random symbols.';
    END IF;

    IF NEW.colour IS NOT NULL AND (
        char_length(NEW.colour) < 2
        OR char_length(NEW.colour) > 30
        OR NEW.colour !~ '^[A-Za-z][A-Za-z\s,/-]*$'
        OR NEW.colour !~ '[A-Za-z]{2,}'
    ) THEN
        RAISE EXCEPTION 'Colour must contain valid colour words (e.g. Black, Dark Blue).';
    END IF;

    IF char_length(NEW.location) < 3 OR char_length(NEW.location) > 100
       OR NEW.location !~ '[A-Za-z]{3,}'
       OR NEW.location ~ '[@#$%^*~`{}|<>+=₹\\]'
       OR NEW.location ~ '(.)\1{4,}' THEN
        RAISE EXCEPTION 'Location must be a realistic campus place (at least 3 letters, no random symbols).';
    END IF;

    IF NEW.event_date IS NULL
       OR NEW.event_date < DATE '2020-01-01'
       OR NEW.event_date > (CURRENT_DATE + 1) THEN
        RAISE EXCEPTION 'Event date must be a valid date from 2020 onward and not in the future.';
    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS validate_items_before_write ON public.items;
CREATE TRIGGER validate_items_before_write
    BEFORE INSERT OR UPDATE ON public.items
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_item_submission();
