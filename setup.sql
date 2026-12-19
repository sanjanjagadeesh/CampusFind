-- CampusFind Security, RLS, Validation, Profile & Transactional RPC Migration
-- Run this whole file once in the Supabase SQL Editor (or run migration_validation_and_profile.sql
-- if you already ran the previous version of setup.sql).
-- It preserves all existing tables, triggers, and data while tightening RLS,
-- adding profile columns (student_id, phone), adding database-side item validation,
-- and adding atomic RPCs for ownership claims and administrator reviews.

-- 0. Ensure profiles supports student_id and phone without duplicating tables
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS student_id text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;

UPDATE public.profiles p
SET student_id = NULLIF(BTRIM(u.raw_user_meta_data ->> 'student_id'), '')
FROM auth.users u
WHERE u.id = p.id
  AND p.student_id IS NULL
  AND NULLIF(BTRIM(u.raw_user_meta_data ->> 'student_id'), '') IS NOT NULL;

-- 1. Ensure anonymous browsing can read active items and their public photos
DROP POLICY IF EXISTS "Public users browse active items" ON public.items;
CREATE POLICY "Public users browse active items"
    ON public.items
    FOR SELECT
    TO anon
    USING (status = 'active');

DROP POLICY IF EXISTS "Authenticated users browse active items" ON public.items;
CREATE POLICY "Authenticated users browse active items"
    ON public.items
    FOR SELECT
    TO authenticated
    USING (
        status = 'active'
        OR reported_by = (SELECT auth.uid())
        OR public.is_admin()
        OR EXISTS (
            SELECT 1
            FROM public.claims c
            WHERE c.item_id = items.id
              AND c.claimant_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS "Public users view photos of active items" ON public.item_photos;
CREATE POLICY "Public users view photos of active items"
    ON public.item_photos
    FOR SELECT
    TO anon
    USING (
        EXISTS (
            SELECT 1
            FROM public.items i
            WHERE i.id = item_photos.item_id
              AND i.status = 'active'
        )
    );

-- 2. Tighten claims RLS (remove overly permissive duplicate insert policy)
DROP POLICY IF EXISTS "Students can submit their own claims" ON public.claims;
DROP POLICY IF EXISTS "Students can view their own claims" ON public.claims;

DROP POLICY IF EXISTS "Users submit claims for active items" ON public.claims;
CREATE POLICY "Users submit claims for active items"
    ON public.claims
    FOR INSERT
    TO authenticated
    WITH CHECK (
        claimant_id = (SELECT auth.uid())
        AND status = 'submitted'
        AND EXISTS (
            SELECT 1
            FROM public.items i
            WHERE i.id = claims.item_id
              AND i.item_type = 'found'
              AND i.status = 'active'
              AND i.reported_by <> (SELECT auth.uid())
        )
    );

-- Allow item photo cleanup when photo DB insert fails or admin removes photo
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'storage'
          AND tablename = 'objects'
          AND policyname = 'Owners or admins delete public item photos'
    ) THEN
        CREATE POLICY "Owners or admins delete public item photos"
            ON storage.objects
            FOR DELETE
            TO authenticated
            USING (
                bucket_id = 'campusfind-public-photos'
                AND (owner = (SELECT auth.uid()) OR public.is_admin())
            );
    END IF;
END $$;

-- 3. Sync signup/email changes & protect restricted changes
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

-- 4. Transactional RPC: Submit an ownership claim and mark item under_claim_review
CREATE OR REPLACE FUNCTION public.submit_ownership_claim(
    p_item_id uuid,
    p_claimant_description text,
    p_distinctive_marks text,
    p_accessories_details text,
    p_additional_information text DEFAULT NULL,
    p_evidence_storage_paths text[] DEFAULT '{}'
)
RETURNS public.claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_item public.items%ROWTYPE;
    v_claim public.claims%ROWTYPE;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Please log in before submitting a claim.';
    END IF;

    IF NULLIF(BTRIM(COALESCE(p_claimant_description, '')), '') IS NULL
       OR NULLIF(BTRIM(COALESCE(p_distinctive_marks, '')), '') IS NULL
       OR NULLIF(BTRIM(COALESCE(p_accessories_details, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Please complete all required ownership verification answers.';
    END IF;

    SELECT *
    INTO v_item
    FROM public.items
    WHERE id = p_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'This item could not be found.';
    END IF;

    IF v_item.item_type <> 'found' THEN
        RAISE EXCEPTION 'Only found items can be claimed.';
    END IF;

    IF v_item.status <> 'active' THEN
        RAISE EXCEPTION 'This item is not open for a new claim.';
    END IF;

    IF v_item.reported_by = v_user_id THEN
        RAISE EXCEPTION 'You cannot claim an item you reported.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.claims c
        WHERE c.item_id = p_item_id
          AND c.claimant_id = v_user_id
          AND c.status IN ('submitted', 'under_review', 'more_evidence_required', 'approved')
    ) THEN
        RAISE EXCEPTION 'You have already submitted a claim for this item.';
    END IF;

    INSERT INTO public.claims (
        item_id,
        claimant_id,
        claimant_description,
        distinctive_marks,
        accessories_details,
        additional_information,
        evidence_storage_paths,
        status
    )
    VALUES (
        p_item_id,
        v_user_id,
        BTRIM(p_claimant_description),
        BTRIM(p_distinctive_marks),
        BTRIM(p_accessories_details),
        NULLIF(BTRIM(COALESCE(p_additional_information, '')), ''),
        COALESCE(p_evidence_storage_paths, '{}'),
        'submitted'
    )
    RETURNING * INTO v_claim;

    PERFORM set_config('campusfind.allow_claim_item_review', 'true', true);

    UPDATE public.items
    SET status = 'under_claim_review'
    WHERE id = p_item_id
      AND status = 'active';

    RETURN v_claim;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_ownership_claim(uuid, text, text, text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_ownership_claim(uuid, text, text, text, text, text[]) TO authenticated;

-- 5. Transactional RPC: Admin approves or rejects an ownership claim
CREATE OR REPLACE FUNCTION public.admin_review_claim(
    p_claim_id uuid,
    p_decision text,
    p_admin_notes text DEFAULT NULL,
    p_rejection_reason text DEFAULT NULL
)
RETURNS public.claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_admin_id uuid := auth.uid();
    v_claim public.claims%ROWTYPE;
    v_item public.items%ROWTYPE;
    v_updated public.claims%ROWTYPE;
    v_notes text := NULLIF(BTRIM(COALESCE(p_admin_notes, '')), '');
    v_reason text := NULLIF(BTRIM(COALESCE(p_rejection_reason, '')), '');
    v_remaining_open integer := 0;
BEGIN
    IF v_admin_id IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator privileges are required.';
    END IF;

    IF p_decision NOT IN ('approved', 'rejected') THEN
        RAISE EXCEPTION 'Invalid claim decision.';
    END IF;

    SELECT *
    INTO v_claim
    FROM public.claims
    WHERE id = p_claim_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ownership claim not found.';
    END IF;

    IF v_claim.status NOT IN ('submitted', 'under_review', 'more_evidence_required') THEN
        RAISE EXCEPTION 'This claim has already been finalized (%).', v_claim.status;
    END IF;

    SELECT *
    INTO v_item
    FROM public.items
    WHERE id = v_claim.item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Associated item not found.';
    END IF;

    UPDATE public.claims
    SET
        status = p_decision,
        admin_notes = v_notes,
        rejection_reason = CASE
            WHEN p_decision = 'rejected' THEN COALESCE(v_reason, v_notes)
            ELSE NULL
        END,
        reviewed_by = v_admin_id,
        reviewed_at = now()
    WHERE id = p_claim_id
    RETURNING * INTO v_updated;

    IF p_decision = 'approved' THEN
        UPDATE public.items
        SET status = 'returned'
        WHERE id = v_claim.item_id;

        UPDATE public.claims
        SET
            status = 'rejected',
            admin_notes = COALESCE(admin_notes, 'Closed because another claim for this item was approved.'),
            rejection_reason = COALESCE(rejection_reason, 'Another ownership claim was approved.'),
            reviewed_by = v_admin_id,
            reviewed_at = now()
        WHERE item_id = v_claim.item_id
          AND id <> p_claim_id
          AND status IN ('submitted', 'under_review', 'more_evidence_required');
    ELSE
        SELECT COUNT(*)
        INTO v_remaining_open
        FROM public.claims
        WHERE item_id = v_claim.item_id
          AND status IN ('submitted', 'under_review', 'more_evidence_required');

        IF v_remaining_open = 0 AND v_item.status = 'under_claim_review' THEN
            UPDATE public.items
            SET status = 'active'
            WHERE id = v_claim.item_id;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (
        actor_id,
        action,
        target_table,
        target_id,
        details
    )
    VALUES (
        v_admin_id,
        'claim_' || p_decision,
        'claims',
        p_claim_id,
        jsonb_build_object(
            'item_id', v_claim.item_id,
            'previous_status', v_claim.status,
            'new_status', p_decision,
            'admin_notes', v_notes
        )
    );

    RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_review_claim(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_review_claim(uuid, text, text, text) TO authenticated;

-- 6. Transactional RPC: Admin updates an item status and records an audit log
CREATE OR REPLACE FUNCTION public.admin_update_item_status(
    p_item_id uuid,
    p_new_status text
)
RETURNS public.items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_admin_id uuid := auth.uid();
    v_item public.items%ROWTYPE;
    v_updated public.items%ROWTYPE;
BEGIN
    IF v_admin_id IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator privileges are required.';
    END IF;

    IF p_new_status NOT IN ('active', 'under_claim_review', 'returned', 'closed', 'removed') THEN
        RAISE EXCEPTION 'Invalid item status.';
    END IF;

    SELECT *
    INTO v_item
    FROM public.items
    WHERE id = p_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Item not found.';
    END IF;

    UPDATE public.items
    SET status = p_new_status
    WHERE id = p_item_id
    RETURNING * INTO v_updated;

    INSERT INTO public.audit_logs (
        actor_id,
        action,
        target_table,
        target_id,
        details
    )
    VALUES (
        v_admin_id,
        'item_status_updated',
        'items',
        p_item_id,
        jsonb_build_object(
            'previous_status', v_item.status,
            'new_status', p_new_status
        )
    );

    RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_item_status(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_item_status(uuid, text) TO authenticated;
