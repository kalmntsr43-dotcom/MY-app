begin;
select plan(18);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('00000000-0000-4000-8000-000000000'||n)::uuid,'authenticated','authenticated',
 'stage6-invite-'||n||'@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()
from generate_series(971,976) n;
insert into public.stores(id,owner_user_id,name,activity) values
('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000971','Invite store A','mixed'),
('10000000-0000-4000-8000-000000000972','00000000-0000-4000-8000-000000000972','Invite store B','mixed');
-- Expired invitation fixture.
insert into public.store_memberships(id,store_id,user_id,role,status,updated_at) values
('60000000-0000-4000-8000-000000000975','10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000975','cashier','invited',now()-interval '8 days');
select ok(not has_function_privilege('anon','public.create_staff_invitation(uuid,uuid,text)','execute'),'anonymous cannot create invitations');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000971',true);
select is(public.create_staff_invitation('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000973','cashier')->>'status','invited','owner invites existing account');
select is((select count(*)::int from public.store_memberships where store_id='10000000-0000-4000-8000-000000000971' and user_id='00000000-0000-4000-8000-000000000973'),1,'one invitation row created');
select is(public.create_staff_invitation('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000973','cashier')->>'status','invited','exact repeat returns same pending invite');
select throws_ok($$select public.create_staff_invitation('10000000-0000-4000-8000-000000000972','00000000-0000-4000-8000-000000000973','cashier')$$,'42501','staff_owner_required','other store not authorized');
select throws_ok($$select public.create_staff_invitation('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000974','owner')$$,'22023','staff_invitation_invalid_input','owner role cannot be invited');
select is(public.create_staff_invitation('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000974','manager')->>'status','invited','separate invitation');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000973',true);
select is(public.current_store_role('10000000-0000-4000-8000-000000000971'),null,'invitation does not grant access');
select is(jsonb_array_length(public.list_my_staff_invitations()),1,'only own invitation returned');
select throws_ok($$select public.create_staff_invitation('10000000-0000-4000-8000-000000000971','00000000-0000-4000-8000-000000000976','cashier')$$,'42501','staff_owner_required','invited member cannot invite others');
select throws_ok($$select public.respond_staff_invitation('10000000-0000-4000-8000-000000000971',(public.list_my_staff_invitations()->0->>'id')::uuid,(public.list_my_staff_invitations()->0->>'updated_at')::timestamptz,'cancel')$$,'42501','staff_invitation_access_denied','invitee cannot impersonate owner cancellation');
select is(public.respond_staff_invitation('10000000-0000-4000-8000-000000000971',(public.list_my_staff_invitations()->0->>'id')::uuid,(public.list_my_staff_invitations()->0->>'updated_at')::timestamptz,'accept')->>'outcome','accept','target explicitly accepts');
select is(public.current_store_role('10000000-0000-4000-8000-000000000971'),'cashier','accepted user receives exact role');
select is(jsonb_array_length(public.list_my_staff_invitations()),0,'accepted invitation cannot be used again');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000975',true);
select throws_ok($$select public.respond_staff_invitation('10000000-0000-4000-8000-000000000971',(public.list_my_staff_invitations()->0->>'id')::uuid,(public.list_my_staff_invitations()->0->>'updated_at')::timestamptz,'accept')$$,'22023','staff_invitation_expired','expired invite rejected');
select is(public.respond_staff_invitation('10000000-0000-4000-8000-000000000971',(public.list_my_staff_invitations()->0->>'id')::uuid,(public.list_my_staff_invitations()->0->>'updated_at')::timestamptz,'decline')->>'outcome','decline','expired invite can be declined');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000971',true);
select is(public.respond_staff_invitation('10000000-0000-4000-8000-000000000971',(select id from public.store_memberships where store_id='10000000-0000-4000-8000-000000000971' and user_id='00000000-0000-4000-8000-000000000974'),(select updated_at from public.store_memberships where store_id='10000000-0000-4000-8000-000000000971' and user_id='00000000-0000-4000-8000-000000000974'),'cancel')->>'outcome','cancel','owner cancels only unaccepted invite');
reset role;
select is((select count(*)::int from public.audit_logs where store_id='10000000-0000-4000-8000-000000000971' and action like 'staff_invitation_%'),5,'creation, acceptance, decline and cancellation audited once');
select * from finish();
rollback;
