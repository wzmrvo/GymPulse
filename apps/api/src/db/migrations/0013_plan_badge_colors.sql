-- Update official 3-tier badge colors to match the verified check system:
-- Solo Gym = Black (#111827), Multi-Branch = Blue (#0066FF), Enterprise = Gold (#D4AF37).

UPDATE subscription_plans
   SET badge_color = '#111827', updated_at = now()
 WHERE code = 'solo_gym';

UPDATE subscription_plans
   SET badge_color = '#0066FF', updated_at = now()
 WHERE code = 'multi_branch';

UPDATE subscription_plans
   SET badge_color = '#D4AF37', updated_at = now()
 WHERE code = 'enterprise';
