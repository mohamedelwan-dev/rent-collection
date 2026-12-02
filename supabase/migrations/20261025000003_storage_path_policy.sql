-- Storage paths are {orgId}/{leaseId}/{filename}; storage.foldername returns
-- only folders, so an org/lease/file path has exactly two folders.
drop policy if exists payment_slips_insert on storage.objects;

create policy payment_slips_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_member(((storage.foldername(name))[1])::uuid)
    and array_length(storage.foldername(name), 1) >= 2
  );
