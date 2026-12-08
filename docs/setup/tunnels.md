# Giving the gateway a public address

The gateway listens on your home computer only, at `http://127.0.0.1:4710`. The app, away from home, needs an
`https` address that leads there. A **tunnel** makes it: it dials out from your computer, so you open nothing on your
router.

Both tunnels below come from other companies and change their screens now and then. These steps were written from their
pages in December 2026; if a step looks different on your screen, their page is the one to trust, and each section links
it. Start the gateway first (`python3 -m tiinygate serve`, see [the guide](guide.md)).

**Pick one:**

| | Tailscale Funnel | Cloudflare Tunnel |
|---|---|---|
| Domain name needed | No | Yes, one you own, managed by Cloudflare |
| Your address | `https://<computer>.<your-tailnet>.ts.net`, fixed | `https://<name you choose>.<your domain>`, fixed |
| Cost | Offered on all Tailscale plans; check their page | A domain costs money; check Cloudflare's page for the tunnel |
| Good for | Most people | People who already have a domain |

Do **not** use a "quick tunnel" (a random address that changes each time you start it): the app would need pairing again
every time.

## Option A: Tailscale Funnel (no domain)

Everything here is on the **home computer**, with a free Tailscale account. Tailscale's own page:
[tailscale.com/kb/1223/funnel](https://tailscale.com/kb/1223/funnel).

1. Install Tailscale on the home computer and sign in (tailscale.com/download).
2. In the Tailscale admin page (login.tailscale.com), under **DNS**, make sure **MagicDNS** and **HTTPS Certificates** are
   on. Funnel also needs to be allowed for your computer; Tailscale's page above shows the one-click way.
3. Start the gateway, then in another terminal:

   ```
   tailscale funnel --bg 4710
   ```

4. It prints your address, like `https://my-computer.tail1234.ts.net`. That is the address to type into the app.
   You can see it again any time:

   ```
   tailscale funnel status
   ```

5. Check it (see step 4 of the guide): open `https://THAT-ADDRESS/health` on your iPhone, on mobile data rather
   than your Wi-Fi so you know it works from outside.

It keeps running after a restart as long as Tailscale itself starts at login (it does by default).

**To close it:** `tailscale funnel reset`.

## Option B: Cloudflare Tunnel (your own domain)

Everything here is on the **home computer**. You need a domain whose DNS is on Cloudflare (a free Cloudflare account).
Cloudflare's own page: [developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).

1. Install `cloudflared` (developers.cloudflare.com, "Downloads").
2. Sign in, once:

   ```
   cloudflared tunnel login
   ```

3. Make the tunnel and give it a name:

   ```
   cloudflared tunnel create tiiny-gateway
   ```

4. Point a name on your domain at it (use a name of your choice):

   ```
   cloudflared tunnel route dns tiiny-gateway tiiny.example.com
   ```

5. Make a file called `config.yml` in the `.cloudflared` folder that step 2 made in your home folder, with this inside
   (the tunnel's id is printed by step 3; the file named after it is next to `config.yml`):

   ```
   tunnel: tiiny-gateway
   credentials-file: /path/to/the-file-step-3-printed.json
   ingress:
     - hostname: tiiny.example.com
       service: http://127.0.0.1:4710
     - service: http_status:404
   ```

6. Run it:

   ```
   cloudflared tunnel run tiiny-gateway
   ```

7. Check it: open `https://tiiny.example.com/health` (your own name) on your iPhone, on mobile data.

**Staying on after a restart:** `cloudflared service install` sets it up as a system service (Cloudflare's page explains
it for each system).

**A note about waiting.** Cloudflare hangs up on a request that is completely silent for 125 seconds. A busy Tiiny can be
slow to start answering, so the gateway sends a small "still here" signal every 15 seconds while it waits. If chats ever
end with a 524 error, that is Cloudflare's timeout; see [troubleshooting.md](troubleshooting.md).

**To close it:** stop `cloudflared` (Ctrl+C, or `cloudflared service uninstall`), then
`cloudflared tunnel delete tiiny-gateway`, then delete the DNS record for your name in the Cloudflare dashboard.

## Your own web server instead

If you already run a web server with https, make it pass requests for one name to `http://127.0.0.1:4710` and do
**nothing else** with them. Streaming must not be held back (turn off response buffering), and long waits must be allowed.
