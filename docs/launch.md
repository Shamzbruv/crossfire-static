# Launch checklist

The old WordPress.com site is kept at its `wpcomstaging.com` address.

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
2. The official address is `https://www.crossfireworshipcenter.org`, a CNAME to Railway. `PUBLIC_URL` in Railway is set to it.
3. WordPress.com protects the records of the bare domain, so point `crossfireworshipcenter.org` at Railway with an ALIAS record if it allows one. Otherwise set up domain forwarding there to `https://www.crossfireworshipcenter.org`: temporary, HTTPS on, paths kept. The server also sends the bare domain to `www`.
4. **Leave every MX, TXT, SPF, DKIM and DMARC record alone.**
5. When Railway shows a certificate, check the site, sign in, and send a form.
6. Update the webhook address in Resend.

**To go back**, remove the forwarding, make the domain primary on WordPress.com again and restore the `www` record from the screenshot.

Keep the WordPress.com plan until the new site has run well for a few weeks, and check that the domain registration itself will continue without it.
