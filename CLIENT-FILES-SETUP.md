# Let clients send videos and files

Clients can send photos from their page straight away. Photos are made smaller on
the client's phone and kept for 60 days.

To let them send full-size photos, videos (up to 200 MB each), PDFs and Office
files, connect a free Vercel Blob store:

1. In Vercel, open the Posterix project and go to **Storage**.
2. Select **Create Storage**, then **Blob**.
3. Set the access to **Private**, and connect the store to the Posterix project.
4. Redeploy. The client page then says "Add photos, videos or files".

There is nothing to type in. Connecting the store gives Posterix the setting it needs.

**What it costs.** The free Vercel plan includes 1 GB of files and 10 GB of
downloads a month, and never charges extra. If you go over, Vercel pauses the
store for 30 days. To stay clear of that, Posterix stops taking new files at
900 MB in total and 400 MB per client, and removes files after 60 days. On a paid
plan, raise the total with `POSTERIX_FILES_LIMIT_MB`.
