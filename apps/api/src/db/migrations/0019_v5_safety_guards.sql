-- ============================================================================
-- Migration 0019: v5 Phase 1 Safety Guards (Stage A Default-Safe)
-- Does NOT modify 0017 or 0018. Seeds `governance.deletion_policy` defaulting
-- BOTH permanent org deletion and financial-record deletion to FALSE.
-- Enabling either requires an explicit Super Admin / owner decision.
-- ============================================================================

INSERT INTO platform_configs (config_key, category, description, value_json, version)
VALUES (
  'governance.deletion_policy',
  'governance',
  'Stage A deletion safeguards: blocks permanent org deletion and financial-record deletion by default (REQUIRES_OWNER_DECISION)',
  '{"allowPermanentOrgDeletion":false,"allowFinancialRecordDeletion":false}'::jsonb,
  1
)
ON CONFLICT (config_key) DO NOTHING;
