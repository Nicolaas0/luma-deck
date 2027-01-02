# Luma on your own server

**Optional, and still a beta.** Luma works fine on one computer. Put it on a server too when you want agents to keep working while your computer is off, and to review and approve from your phone.

You end up with Luma running day and night on a Linux server, opened at `https://<server>.<tailnet>.ts.net` from your own devices only.

It takes a handful of terminal commands and some comfort with Linux. If a step shows something else than what is written here, stop there and look at [If it does not work](#if-it-does-not-work).

**Only want to watch a server from Luma?** Then you do not need Luma on it. Go straight to [step 6](#6-connect-your-computer).

## What you need

- A server with Ubuntu or Debian, 64-bit, that you can reach over SSH as a user who can use `sudo`. 4 GB of memory is a comfortable start; each session at work takes several hundred MB
- A [Tailscale](https://tailscale.com) account. The free personal plan is enough
- A paid Claude plan, the same as on your computer

## Safety, before you start

- **Agents run commands on the server.** That is why Luma gets a user of its own below, without `sudo`. Keep it that way.
- **Luma has no login of its own.** Tailscale is the lock on the door: only your account gets in. Never open port 4310 in a firewall, and do not use Tailscale Funnel.
- Do not share the server with your Tailscale account signed in on somebody else's device.

Replace everything in `<...>` with your own.

## 1. Tailscale

1. Install Tailscale on your phone and your computer, and sign in with the same account on both.
2. On the server:

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```

   Open the link it shows and sign in.
3. In the Tailscale admin console, under **DNS**, turn on **MagicDNS** and then **HTTPS Certificates**. The name of the server ends up in a public list of certificates, so do not give it a secret name.
4. Under **Machines**, note the full name of the server: `<server>.<tailnet>.ts.net`. Do not give the server a tag.

## 2. A user for Luma, and Node.js

```bash
sudo apt update && sudo apt install -y git curl xz-utils
sudo adduser --disabled-password --gecos "" luma
sudo -iu luma
```

You are now the user `luma`. Install Node.js 22 for this user:

```bash
arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
base=https://nodejs.org/dist/latest-v22.x
f=$(curl -fsS $base/SHASUMS256.txt | grep -o "node-v22[^ ]*-linux-$arch.tar.xz")
curl -fsSO $base/$f
curl -fsS $base/SHASUMS256.txt | grep " $f\$" | sha256sum -c -
mkdir -p node code && tar -xJf $f -C node --strip-components=1 && rm $f
echo 'export PATH=$HOME/node/bin:$PATH' >> ~/.profile && . ~/.profile
node -v
```

It should say `OK`, and then `v22.12` or newer.

## 3. Luma and Claude

Still as `luma`:

```bash
git config --global user.name "<your name>"
git config --global user.email "<your git email>"
git clone https://github.com/Nicolaas0/luma-deck.git ~/luma-deck
cd ~/luma-deck
git checkout -q "$(git tag -l 'v*' | sort -V | tail -n 1)"
npm ci --omit=dev
arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
./node_modules/@anthropic-ai/claude-agent-sdk-linux-$arch/claude auth login
```

The `git checkout` line takes the latest release, the same one the Update button gives your computer.

Open the sign-in link in the browser on your computer. If it gives you a code, paste it in the terminal. Then type `exit` to go back to your own user.

## 4. Start it with the server

```bash
sudo tee /etc/luma.env >/dev/null <<'END'
LUMA_TAILSCALE_HOST=<server>.<tailnet>.ts.net
LUMA_TAILSCALE_USER=<your Tailscale login, usually an email address>
END
sudo cp /home/luma/luma-deck/deploy/luma.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now luma
journalctl -u luma -n 20 --no-pager
```

The log should have a line that starts with `also: https://<server>`.

## 5. Open the door, for you only

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:4310
sudo tailscale serve --bg --https=8450 http://127.0.0.1:4311
tailscale serve status
```

The second line is for HTML pages you open inside Luma.

Now open `https://<server>.<tailnet>.ts.net` on your phone, with Tailscale on. Luma starts with its setup, like it did on your computer. The folder is typed there: your projects go in `/home/luma/code`. In the phone's browser, **Add to Home Screen** makes it look like an app.

Check the lock too: turn Tailscale off on your phone. The page should not open any more.

## 6. Connect your computer

This gives you the Server page (numbers, alerts, a terminal). With Luma on the server the menu of the server icon in the top bar also has **Sync all** and, in the desktop app, **Laptop** and **VPS**.

Luma uses the SSH key of your computer. In PowerShell, make one if you have none, and put it on the server. Skip this when `ssh` already gets you in without a password.

```powershell
ssh-keygen -t ed25519
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh <user>@<server address> "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

A key with a passphrase only works while the Windows `ssh-agent` holds it.

Add the server to `C:\Users\<you>\.ssh\config` (a plain text file without an extension; make it if it is not there):

```
Host my-server
  HostName <server address>
  User <user>
```

Connect once by hand, so your computer knows the server:

```powershell
ssh my-server
```

Answer `yes` to the question about the fingerprint. Next time it should let you in without asking anything.

Then, in Luma on your computer: **Settings > Your server > Look again**, and **Use this server**.

**Sync all** writes in Luma's folders on the server, so it needs an SSH user that is `root` or `luma`. The terminal in Luma has the rights of the user you put here: as `root`, a command runs at once and cannot be undone.

## Your projects

Clone them on the server as `luma` (`sudo -iu luma`, then `cd ~/code && git clone <address>`), and make a project in Luma for each folder. Or let **Sync all** bring the projects both sides have to the same version.

`.env` files never go along, so copy those yourself. `node_modules` does not either: run `npm install` on the server.

The two Lumas stay separate: sessions, crew, mods, settings and the inbox do not follow each other. The session list on your computer does show the sessions of the server, marked **VPS**, to look at: a click opens the one on the server.

## Updating

The Update button is off on the server. Update it after your computer, so both have the same version. Decide what waits in its inbox and let running sessions finish first: a restart stops them.

```bash
sudo -iu luma bash -lc 'cd ~/luma-deck && git fetch -q --tags && git checkout -q "$(git tag -l "v*" | sort -V | tail -n 1)" && npm ci --omit=dev'
sudo systemctl restart luma
```

## What is different on a server

- Folders are typed, there is no Windows folder window.
- An API key cannot be saved in Luma there. Sign in with `auth login` as in step 3.
- Windows apps, and the Chrome on your computer, are not there for the agents.
- Everything Luma keeps is in `/home/luma/luma-deck/data`. Turn on snapshots or backups at your server provider.

## If it does not work

| What you see | What to do |
|---|---|
| `{"error":"forbidden"}` | The address or the login in `/etc/luma.env` is not right. Fix it, then `sudo systemctl restart luma` |
| The page does not open at all | Tailscale is off on this device, or `tailscale serve status` is empty |
| Error 502 | Luma is not running. Look in `journalctl -u luma -n 50 --no-pager` |
| Claude is not connected | Run `auth login` again as the user `luma`, not as your own user |
| **Cannot sign in** in Settings | `ssh my-server` in PowerShell has to work first, without a password |
| Your server is not in the list | It needs a `Host` in the SSH config. A `Host` for a Git service such as GitHub is left out |

## Taking it away

`sudo tailscale serve reset` closes the door (also for anything else you serve that way), and `sudo systemctl disable --now luma` stops Luma. On your computer: **Settings > Your server > Stop using**.
