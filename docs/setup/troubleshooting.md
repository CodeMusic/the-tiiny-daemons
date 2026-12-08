# When something does not work

**DRAFT: the app's wording below is taken from the design, and the app is not built yet. Check each message against the
real app when it exists.**

Start with the computer: is the gateway running (`python3 -m tiinygate serve`) and does
`https://YOUR-ADDRESS/health` show `{"gateway": "tiiny-daemons", "version": 1}` in a browser? Most trouble is one of those two.

## While setting up the app (the Connect screen)

The app says which step failed:

| The app says | What it means | What to do |
|---|---|---|
| The address was not found | The phone cannot find that address at all | Check for typing mistakes. Open the address plus `/health` in the phone's browser. If that fails too, the tunnel is down (see [tunnels.md](tunnels.md)). |
| It is not a gateway | Something answered, but it is not this gateway | The address points at the wrong thing. It must be the tunnel address, and the tunnel must point at port 4710. |
| The code was wrong or too old | The code does not match, or 10 minutes passed | Make a new one: `python3 -m tiinygate pair`, and type it without delay. After ten wrong tries pairing waits ten minutes. |
| The gateway is fine, but the Tiiny can't be reached | The gateway works; the Tiiny does not answer it | Is the Tiiny on and on the same network as the home computer? Did its address change (TiinyOS shows it)? If so, run `setup` again. |

Plain `http` is accepted only for an address at home, never for the public one.

## Later, in the app

| You see | Cause and fix |
|---|---|
| An answer marked as coming from another mind, not the Tiiny | The Tiiny was busy, away or silent for 20 seconds, so a mind from `minds` answered. The Tiiny is tried again on the next message. |
| An answer that stopped part way, with *Try again* | The connection broke after the answer began. What came is kept; *Try again* asks once more. |
| The phone's own AI answers, with a shorter persona | The phone could not reach the gateway at all. Check the computer is on, the gateway is running and `/health` works. |
| Songs only offered as the daemon's short song | The Tiiny's music model is not loaded and no other mind makes songs. Load it in TiinyOS, or add an `acestep` mind. |
| *Not allowed* on downloading, loading or deleting | This phone was paired as chat only. Revoke it and pair again without `--chat-only`. |
| Chats end with a 524 error | Cloudflare's 125-second silence timeout. The Tiiny may be very busy; try again, or ask for a shorter reply. |

## Messages from the command line

| It says | Do this |
|---|---|
| `The gateway isn't set up yet.` | Run `python3 -m tiinygate setup`. |
| `Nothing answered at ...` | Check the Tiiny's address and that both machines are on the same network. |
| `The Tiiny did not accept that key.` | Copy the key again from TiinyOS > Settings > API Key. |
| `Port 4710 is already in use` | Another gateway is already running (look for another terminal window), or something else uses the port. `serve --port 4712` picks another, and the tunnel must point at it. |
| `... can't be read` | The settings or phones file is damaged. Run `setup` again; for `phones.json`, delete it and pair again. |
| `The commands page could not start` | Something else uses port 4711. Everything but the page works. To have the page too, stop the gateway and start it with `serve --page-port 4713`. |
| `The commands page isn't running` | Start the gateway (`python3 -m tiinygate serve`), leave its window open, and run `settings` again. |
| `That command did not work` (start at login) | Run the command it printed yourself, and read what it says. |

## Still stuck?

Run `python3 -m tiinygate demo` and pair the app to it. If that works, the app and the tunnel are fine and the problem
is between the gateway and your Tiiny (or your settings). If it does not, the problem is the tunnel or the app.
