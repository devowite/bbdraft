-- storage bucket per-file limit raised to 50 MB
update storage.buckets set file_size_limit = 52428800 where id = 'draft-assets';
