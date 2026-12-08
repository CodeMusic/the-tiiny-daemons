# When something does not work

Start with the computer: is the gateway running (`python3 -m tiinygate serve`) and does
`https://YOUR-ADDRESS/health` show `{"gateway": "tiiny-daemons", "version": 1}` in a browser? Most trouble is one of those two.

## While setting up the app (the Connect screen)

The app says which step failed:

| The app says | What it means | What to do |
|---|---|---|
| **Check the address** | It isn't one the app can use | It looks like `https://name.example.com`: the one from [tunnels.md](tunnels.md), not the computer's own number (such as 192.168.1.5). |
| **Address not found** | The phone cannot find that address at all | Check for typing mistakes. Open the address plus `/health` in the phone's browser. If that fails too, the tunnel is down (see [tunnels.md](tunnels.md)). With Tailscale Serve, check that Tailscale is on, on the iPhone too. |
| **Not a gateway** | Something answered, but it is not this gateway | The address points at the wrong thing. It must be the tunnel address, and the tunnel must point at port 4710. |
| **Code not accepted** | The code does not match, or 10 minutes passed | Make a new one: `python3 -m tiinygate pair`, and type it without delay. After ten wrong tries pairing waits ten minutes. |
| **Tiiny not reached** | Your phone is paired, but the Tiiny does not answer the gateway | Is the Tiiny on and on the same network as the home computer? Did its address change (TiinyOS shows it)? If so, run `setup` again. |

The address is always `https`, at home too: the gateway itself answers only its own computer. (Plain `http` works for
`localhost` alone, in the simulator.)

## Later, in the app

| You see | Cause and fix |
|---|---|
| An answer marked as coming from another mind, not the Tiiny | The Tiiny was busy, away or silent for 20 seconds, so a mind from `minds` answered. The Tiiny is tried again on the next message. |
| An answer that stopped part way, with *Try again* | The connection broke after the answer began. What came is kept; *Try again* asks once more. |
| An answer marked as this iPhone's | Nothing at home could answer. **Settings** in the app says whether it is the home computer or the Tiiny that isn't reached. Check that the computer is on, the gateway is running and `/health` works. |
| *Home computer not reached*, or *Tiiny not reached*, in Settings | The first: the gateway or the tunnel is off, or Tailscale is off on the iPhone. The second: the gateway is fine, and the Tiiny isn't answering it. |
| Songs only offered as the daemon's short song | The Tiiny's music model is not loaded and no other mind makes songs. Load it in TiinyOS, or add an `acestep` mind. |
| *This phone can only chat* | This phone was paired as chat only. Revoke it and pair again without `--chat-only`. |
| Chats end with a 524 error | Cloudflare's 125-second silence timeout. The Tiiny may be very busy; try again, or ask for a shorter reply. |

## Messages from the command line

| It says | Do this |
|---|---|
| `The gateway isn't set up yet.` | Run `python3 -m tiinygate setup`. |
| `Nothing answered at ...` | Check the Tiiny's address and that both machines are on the same network. |
| `The Tiiny did not accept that key.` | Copy the key again from TiinyOS > Settings > API Key. |
| `Port 4710 is already in use` | Another gateway is already running (look for another terminal window, or it was started at login), or something else uses the port. `serve --port 4712` picks another, and the tunnel must point at it. |
| `... can't be read` | The settings or phones file is damaged. Run `setup` again; for `phones.json`, put back a copy or delete it and pair again. Until then no phone can get in. |
| `A mind can't be named tiiny or phone` | Those names are taken. Give it another. |
| `The commands page could not start` | Something else uses port 4711. Everything but the page works. To have the page too, stop the gateway and start it with `serve --page-port 4713`. |
| `The commands page can't be opened` | The gateway couldn't write in its settings folder. Check that you may write there, then start it again. |
| `The commands page isn't running` | Start the gateway (`python3 -m tiinygate serve`), leave its window open, and run `settings` again. |
| `That command did not work` (start at login) | Run the command it printed yourself, and read what it says. |

## Still stuck?

Run `python3 -m tiinygate demo` and pair the app to it. If that works, the app and the tunnel are fine and the problem
is between the gateway and your Tiiny (or your settings). If it does not, the problem is the tunnel or the app.
