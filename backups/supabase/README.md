# Noble Marketplace — Supabase source backup

Backup snapshot date: 2026-12-03  
Supabase project: Noblemarketplace  
Project reference: `fqojhufgxeeezsbkjyvb`  
Region: `eu-west-1`

This folder preserves the deployed Edge Function source files retrieved from the confirmed live Supabase project. These copies are version-controlled in the Noble Marketplace GitHub repository.

## Edge Functions included

| Function | Deployed version | Backup file |
|---|---:|---|
| noble-message-alert | 8 | `functions/noble-message-alert/index.ts` |
| create-order | 5 | `functions/create-order/index.ts` |
| verify-paystack | 5 | `functions/verify-paystack/index.ts` |
| marketplace-ai | 5 | `functions/marketplace-ai/index.ts` |
| noble-admin-ai | 6 | `functions/noble-admin-ai/index.ts` |
| initialize-paystack | 6 | `functions/initialize-paystack/index.ts` |

## Migration history recorded at snapshot

The live project reported these 14 migrations:

- 20261203010253 add_order_auto_cancel_countdown
- 20261203012310 save_phone_on_new_user_profiles
- 20261203013650 create_secure_order_shipments
- 20261203034733 add_real_estate_and_special_listing_details
- 20261203041455 noble_paystack_payment_confirmation
- 20261203041706 noble_refund_requests_and_buyer_cancellation
- 20261203041807 noble_refund_payout_safeguards
- 20261203041857 noble_supplier_and_partner_directory
- 20261203042032 allow_partner_reapplication_after_rejection
- 20261203042130 noble_security_and_rls_hardening
- 20261203042313 noble_order_cancellation_payment_safeguards
- 20261203042350 noble_store_paystack_authorization_urls
- 20261203042429 noble_prevent_duplicate_pending_paystack_transactions
- 20261203042438 noble_expiry_respects_in_progress_payments

## Important backup limits

This is a source-code backup of the six deployed Edge Functions plus an inventory of migration history. It is **not** a complete Supabase disaster-recovery backup.

It does not contain:
- A PostgreSQL database dump with table data, schema, indexes, triggers, policies, and database functions.
- Supabase Auth user records or password hashes.
- Storage bucket files.
- Supabase project settings, authentication provider configuration, SMTP settings, or environment secrets.
- Paystack, Resend, VAPID, OpenAI, or Supabase secret values.

Do not put secret keys, passwords, service-role keys, database passwords, or private credentials in this GitHub repository. Keep secrets in a secure password manager and re-enter them in Supabase when restoring.

## Website source backup

The main website source is version-controlled in the repository root. Download the full repository from:
https://github.com/noblemarketplace/Noble-marketplace/archive/refs/heads/main.zip

## Remaining recommended exports

1. In Supabase Dashboard, open the confirmed Noblemarketplace project and create/download a database backup or use Supabase CLI `db dump` with a secure database password.
2. Export Storage bucket objects separately.
3. Record Auth provider settings and redirect URLs without exporting or sharing passwords/secrets.
4. Export ChatGPT data separately using ChatGPT Settings → Data Controls → Export Data.

Snapshot inventory only; no live database records or credentials are included in this folder.
