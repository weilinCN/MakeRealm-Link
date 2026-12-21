# MakeRealm Link cloud

These files mirror the deployed Worker entry and API. The shared UI lives in ../web. For a separate deployment, copy index.html, app.js and style.css beside index.ts and bundle with Vite raw imports. Bind DB to D1 and BUCKET to R2. Apply schema.sql to a new database once before routing traffic. Use an HTTPS origin for the secure session cookie. Keep the isolated cloud storage and self-hosted Python data separate. No credentials or user records belong in this repository.
