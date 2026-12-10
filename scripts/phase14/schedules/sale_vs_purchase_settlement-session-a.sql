\set ON_ERROR_STOP on
-- Phase 14 independent-session schedule contract.
-- Requires a test-only adapter installed in a disposable local phase14_test_* database.
-- The adapter must call the real business RPCs and emit reconciliable outcome evidence.
select to_regprocedure('public.phase14_test_run_session(text,text)') is not null as adapter_available \gset
\if :adapter_available
  -- This first statement commits the arrival marker independently.
  select public.phase14_test_arrive('sale_vs_purchase_settlement', 'A');
  -- The adapter waits until both distinct PostgreSQL sessions have arrived.
  select public.phase14_test_run_session('sale_vs_purchase_settlement', 'A');
\else
  \echo 'MISSING TEST ADAPTER: public.phase14_test_run_session(text,text). No business operation was attempted.'
  \quit 78
\endif
