# Let clients send videos and files

Clients can send photos from their page straight away. Photos are made smaller on
the client's phone and kept for 60 days.

To let them send full-size photos, videos (up to 200 MB each), PDFs and Office
files, connect a free Vercel Blob store:

1. In Vercel, open the Posterix project and select **Storage** in its sidebar.
2. Select **Create Storage**, choose **Blob**, then **Continue**.
3. Set the access to **Private**. The code only works with a private store.
4. Name it, for example `client-files`. Leave **Add a read-write token env var to
   this connection** off, and don't set a custom prefix.
5. Select **Create**. Vercel connects the store to the project.
6. Redeploy, because a running deployment doesn't see new settings. The client
   page then says "Add photos, videos or files".

There are no keys to copy. Vercel adds `BLOB_STORE_ID`, and Posterix signs in to
the store with the short-lived pass Vercel gives each deployment.

**What it costs.** The free Vercel plan includes 1 GB of files and 10 GB of
downloads a month, and never charges extra. If you go over, Vercel pauses the
store for 30 days. To stay clear of that, Posterix:

- stops taking new files at 900 MB in total and 400 MB per client,
- takes up to 900 files in 30 days (the free plan counts each one twice),
- stops opening stored files after 8 GB in 30 days,
- removes files after 60 days.

These totals cover every workspace together. On a paid plan, set
`POSTERIX_FILES_LIMIT_MB` to the total you want, which also lifts the monthly stops.
