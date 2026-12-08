alter table public.shipment_feedback drop constraint if exists shipment_feedback_feedback_type_check;
alter table public.shipment_feedback add constraint shipment_feedback_feedback_type_check check (
  feedback_type = any (array[
    'delivery_confirmation'::text,
    'delivery_issue'::text,
    'delivery_feedback'::text
  ])
);

alter table public.shipment_feedback drop constraint if exists shipment_feedback_message_check;
alter table public.shipment_feedback add constraint shipment_feedback_message_check check (
  (feedback_type = 'delivery_confirmation' and message is null)
  or (
    feedback_type in ('delivery_issue', 'delivery_feedback')
    and message is not null
    and char_length(btrim(message)) >= 10
    and char_length(btrim(message)) <= 2000
  )
);

-- Correct the known positive comment that was mistakenly submitted through
-- the delivery-problem form. It must not be treated as an unresolved complaint.
update public.shipment_feedback
set feedback_type = 'delivery_feedback',
    updated_at = now()
where id = '493efa2e-20c4-443a-abe5-36de200a2067'
  and feedback_type = 'delivery_issue'
  and message = 'Love your product and delivery service';
