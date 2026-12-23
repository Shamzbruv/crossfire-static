# Launch checklist

The new site runs at its Railway address, hidden from search engines, until the domain moves. Nothing here affects the current WordPress.com site until step 4.

## 1. Accounts
Create a Super Admin account for the church and one for whoever maintains the site. Then suspend the temporary setup account.

## 2. Email (Resend)
1. In Resend, add the domain **`notify.crossfireworshipcenter.org`**. Use that subdomain, not the main domain.
2. Resend lists DNS records whose names all end in `notify`. **Add** them where the domain's DNS is managed (WordPress.com). Do not change or delete any existing record. The church's own mailbox uses records on the main domain, and these do not touch them.
3. When Resend says *Verified*, create an API key with *Sending access* only.
4. Add a webhook in Resend to `https://<site address>/api/webhooks/resend` for the sent, delivered, bounced, complained and failed events.
5. In Railway → *website* → *Variables*, add `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET`.
6. In the portal, open **Settings** → **Send me a test**.

Requests are saved while email is not connected. Emails more than a day old are marked as not sent, so nobody gets stale mail.

## 3. Church review
- Check every page, on a phone too.
- Submit each form once, then delete the test records.
- Review the draft gallery albums and publish the ones you approve.
- Add the regular services as repeating events.
- Correct the phone number, stories and ministry details.

## 4. Move the domain
1. Export the WordPress.com site and keep the file. Take a screenshot of the full DNS list.
2. In Railway → *website* → *Settings* → *Networking*, add `crossfireworshipcenter.org` and `www.crossfireworshipcenter.org`. Railway shows the records to create.
3. In Railway → *Variables*, set `PUBLIC_URL` to `https://crossfireworshipcenter.org`.
4. In DNS, change **only** the website records (the ones for `@` and `www`) to Railway's values. **Leave every MX, TXT, SPF, DKIM and DMARC record alone.**
5. When Railway shows a certificate, check the site, sign in, and send a form.
6. Update the webhook address in Resend.

**To go back**, restore the two website records from the screenshot.

Keep the WordPress.com plan until the new site has run well for a few weeks, and check that the domain registration itself will continue without it.
