-- Spin and win: wins are drawn spin by spin until the customer has won their total (no fixed number of spins), and
-- admins can raise the total by $1 to open their spins again. Spins no longer count against a schedule.
ALTER TABLE "spin_allowances" DROP CONSTRAINT "spin_allowances_progress_check";
ALTER TABLE "spin_allowances" ADD CONSTRAINT "spin_allowances_progress_check"
  CHECK ("spins_used" >= 0 AND "won_cents" >= 0 AND "won_cents" <= "total_cents");
