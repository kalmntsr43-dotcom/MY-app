-- FIN03: only disposable pgTAP fixtures, no changes to historical production rows.
begin;
select plan(22);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-8000-000000000503','authenticated','authenticated','fin03-owner-503@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into public.stores(id,owner_user_id,name,activity)
values('10000000-0000-4000-8000-000000000503','00000000-0000-4000-8000-000000000503','FIN03 disposable payroll','mixed');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000503',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('fin03.store','10000000-0000-4000-8000-000000000503',true);
select set_config('fin03.today',((now() at time zone 'Asia/Aden')::date)::text,true);
select set_config('fin03.employee',public.employee_cloud_create(current_setting('fin03.store')::uuid,'FIN03 payroll',null,null,null,null,'fin03-create-employee')::text,true);
select set_config('fin03.term',public.employee_cloud_set_pay_term(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'weekly',1,'day',3,current_setting('fin03.today')::date-10,'fin03-small-term')::text,true);
select set_config('fin03.zero_work',public.employee_cloud_record_work(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,current_setting('fin03.term')::uuid,current_setting('fin03.today')::date-2,'day',1,null,'fin03-zero-work')::text,true);
select throws_ok($q$ select public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.zero_work')::uuid,'fin03-zero-approval') $q$,'P0001','employee_wage_out_of_safe_range','rounded zero wage rejected without inventing a minimum');
select is((select status from public.employee_work_entries where id=current_setting('fin03.zero_work')::uuid),'draft','rejected approval leaves draft unchanged');
select is((select count(*) from public.employee_ledger_entries where employee_id=current_setting('fin03.employee')::uuid),0::bigint,'no accrual created by rounded zero wage');

select set_config('fin03.valid_work',public.employee_cloud_record_work(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,current_setting('fin03.term')::uuid,current_setting('fin03.today')::date-2,'day',2,null,'fin03-valid-work')::text,true);
select set_config('fin03.valid_ledger',public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.valid_work')::uuid,'fin03-valid-approval')::text,true);
select is((select amount_yer from public.employee_ledger_entries where id=current_setting('fin03.valid_ledger')::uuid),1::bigint,'valid fractional wage rounds exactly');

select set_config('fin03.large_employee',public.employee_cloud_create(current_setting('fin03.store')::uuid,'FIN03 large',null,null,null,null,'fin03-large-employee')::text,true);
select set_config('fin03.large_term',public.employee_cloud_set_pay_term(current_setting('fin03.store')::uuid,current_setting('fin03.large_employee')::uuid,'weekly',9007199254740991,'day',5,current_setting('fin03.today')::date-10,'fin03-large-term')::text,true);
select set_config('fin03.large_work',public.employee_cloud_record_work(current_setting('fin03.store')::uuid,current_setting('fin03.large_employee')::uuid,current_setting('fin03.large_term')::uuid,current_setting('fin03.today')::date-2,'day',2,null,'fin03-large-work')::text,true);
select set_config('fin03.large_ledger',public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.large_work')::uuid,'fin03-large-approval')::text,true);
select is((select amount_yer from public.employee_ledger_entries where id=current_setting('fin03.large_ledger')::uuid),3602879701896396::bigint,'large intermediate product gives the exact client wage');
select set_config('fin03.overflow_work',public.employee_cloud_record_work(current_setting('fin03.store')::uuid,current_setting('fin03.large_employee')::uuid,current_setting('fin03.large_term')::uuid,current_setting('fin03.today')::date-1,'day',6,null,'fin03-overflow-work')::text,true);
select throws_ok($q$ select public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.overflow_work')::uuid,'fin03-overflow-approval') $q$,'P0001','employee_wage_out_of_safe_range','wage exceeding safe range is rejected');
select is((select status from public.employee_work_entries where id=current_setting('fin03.overflow_work')::uuid),'draft','overflow did not approve the work');

select set_config('fin03.closed_work',public.employee_cloud_record_work(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,current_setting('fin03.term')::uuid,current_setting('fin03.today')::date-1,'day',3,null,'fin03-closed-work')::text,true);
select lives_ok($q$ select public.apply_day_close_sync_event(current_setting('fin03.store')::uuid,'50000000-0000-4000-8000-000000000503',current_setting('fin03.today')::date-1,0,0,0,null,'fin03-close') $q$,'close the prior date on an empty cash ledger');
select throws_ok($q$ select public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.closed_work')::uuid,'fin03-closed-approval') $q$,'P0001','employee_posting_day_closed','new accrual in closed period rejected');
select is((select status from public.employee_work_entries where id=current_setting('fin03.closed_work')::uuid),'draft','closed period approval leaves draft intact');
select throws_ok($q$ select public.employee_cloud_post_adjustment(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'bonus_accrual',100,current_setting('fin03.today')::date-2,'bonus',null,'fin03-late-bonus') $q$,'P0001','employee_posting_day_closed','non-cash bonus cannot change closed period');
select throws_ok($q$ select public.employee_cloud_post_adjustment(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'deduction',1,current_setting('fin03.today')::date-1,'deduction',null,'fin03-late-deduction') $q$,'P0001','employee_posting_day_closed','non-cash deduction cannot change closed period');
select is(public.employee_cloud_approve_work(current_setting('fin03.store')::uuid,current_setting('fin03.valid_work')::uuid,'fin03-valid-approval'),current_setting('fin03.valid_ledger')::uuid,'completed accrual replay survives close');
select is((select count(*) from public.employee_ledger_entries where employee_id=current_setting('fin03.employee')::uuid),1::bigint,'closed period retained exactly its original entry');

-- Force a session calendar that differs from Aden, regardless of CI wall time.
select set_config('TimeZone',case when (now() at time zone 'Pacific/Kiritimati')::date<>current_setting('fin03.today')::date then 'Pacific/Kiritimati' else 'Pacific/Honolulu' end,true);
select isnt(current_date,current_setting('fin03.today')::date,'test session calendar differs from Aden');
select set_config('fin03.reversal',public.employee_cloud_reverse_movement(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,current_setting('fin03.valid_ledger')::uuid,'FIN03 correction')::text,true);
select is((select date_key from public.employee_ledger_entries where id=current_setting('fin03.reversal')::uuid),current_setting('fin03.today')::date,'new reversal uses Aden calendar');
select is((select sum(payable_delta)::bigint from public.employee_ledger_entries where employee_id=current_setting('fin03.employee')::uuid and date_key<current_setting('fin03.today')::date),1::bigint,'original closed payroll total stays unchanged');

select set_config('fin03.max_entry',public.employee_cloud_post_adjustment(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'bonus_accrual',9007199254740991,current_setting('fin03.today')::date,'max',null,'fin03-max-bonus')::text,true);
select throws_ok($q$ select public.employee_cloud_post_adjustment(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'bonus_accrual',2,current_setting('fin03.today')::date,'overflow',null,'fin03-overflow-bonus') $q$,'P0001','employee_ledger_out_of_safe_range','unsafe cumulative payroll rejected atomically');
select is((select sum(payable_delta)::bigint from public.employee_ledger_entries where employee_id=current_setting('fin03.employee')::uuid),9007199254740991::bigint,'exact employee payable retained after overflow rejection');
select throws_ok($q$ select public.employee_cloud_post_adjustment(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'bonus_accrual',1,'infinity'::date,'invalid date',null,'fin03-infinite-posting') $q$,'P0001','employee_posting_date_invalid','infinite posting date rejected before persistence');
select throws_ok($q$ select public.employee_cloud_set_pay_term(current_setting('fin03.store')::uuid,current_setting('fin03.employee')::uuid,'weekly',100,'day',3,'infinity'::date,'fin03-infinite-term') $q$,'P0001','employee_posting_date_invalid','infinite pay term rejected atomically');
select is((select count(*) from public.employee_pay_terms where employee_id=current_setting('fin03.employee')::uuid and effective_to is null),1::bigint,'failed pay term insert leaves original term open');

select * from finish();
rollback;
