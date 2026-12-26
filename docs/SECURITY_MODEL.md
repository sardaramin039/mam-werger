# MAM WERGÊR — SECURITY & DATA ISOLATION MODEL

## 1. Authentication & JWT Scoping
- All long-form translation API endpoints require JWT authentication verified via `requireAuth` and `longFormAuth`.
- Requests lacking a valid Bearer token return HTTP 401 Unauthorized.

## 2. Row-Level Security (RLS) & Job Ownership
- All Supabase database tables (`documents`, `translation_jobs`, `translation_checkpoints`, etc.) enforce RLS policies (`auth.uid() = user_id`).
- `verifyJobOwnership` middleware rejects cross-user access attempts with HTTP 403 Forbidden.

## 3. File Upload & Input Security
- MIME type and magic number validation performed via `fileSecurityGuard`.
- Upload size capped at 500MB.
- Path traversal sequences (e.g. `../`, `/etc/passwd`) are strictly sanitized.
- Prompt injection isolation boundaries wrap untrusted user content before submission to AI models.
