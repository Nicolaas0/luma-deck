<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/session-dark.webp">
  <img src="docs/images/showcase.webp" alt="Luma in motion: a brief is typed, an agent reads, builds and tests, the hand-in is approved in the inbox, and the crew is shown" width="100%">
</picture>

<h1>Luma</h1>

**Give coding work to a crew of AI agents. Watch them build. Approve what lands.**

A desktop app that runs Claude and Gemini agents on your own computer.

<a href="https://github.com/Nicolaas0/luma-deck/releases/latest"><img src="docs/images/download.svg" alt="Download for Windows" height="48"></a>

[Install](#install) &nbsp;·&nbsp; [First steps](#first-steps) &nbsp;·&nbsp; [On a server](docs/SERVER.md) &nbsp;·&nbsp; [Full guide](docs/GUIDE.md)

</div>

<br>

## One agent is easy to follow. Five are not.

Luma puts them in one window, shows what each one is doing, and brings you every result, question and permission in a single inbox.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.webp">
  <img src="docs/images/session-light.webp" alt="A session in Luma: the list of sessions, an agent's work in the middle, and its steps and plan on the right" width="100%">
</picture>

<br>

## You decide what lands

Every hand-in is one page: the answer first, then what to read before you approve, what changed, what was tested and every file with its diff. Approve it, ask for changes or reject it. Your answer goes straight back into the session.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.webp">
  <img src="docs/images/inbox-light.webp" alt="The review inbox: what waits for you and what you approved on the left, a hand-in with one item not done and what changed on the right" width="100%">
</picture>

<br>

<table>
<tr>
<td width="50%" valign="top">

### A crew, not one chat

Planner, builder, reviewer, researcher. Give each a focus, a model, a voice and knowledge of its own. No code needed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/crew-dark.webp">
  <img src="docs/images/crew-light.webp" alt="The crew page: one agent's card with its focus, prompt, model and effort" width="100%">
</picture>

</td>
<td width="50%" valign="top">

### The whole project on one page

What is running, what waits for you, the plan, the branch, a map of the site and the cost.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/project-dark.webp">
  <img src="docs/images/project-light.webp" alt="A project page: its newest sessions, and beside them the status, plan, branch, crew, map and cost" width="100%">
</picture>

</td>
</tr>
<tr>
<td valign="top">

### Big work in phases

A plan is split into parts. Each part is built and reviewed on its own, and you see how far it is.

</td>
<td valign="top">

### Cost in view

See what each session, agent and project spends, and give a team a budget. The bar at the bottom shows how much of your plan is used.

</td>
</tr>
<tr>
<td valign="top">

### Ask before you build

A quick chat with Luma to think out loud. It searches the web, looks at sites, names its sources, and turns the talk into a task when you are ready.

</td>
<td valign="top">

### See the real page

An HTML file opens live inside Luma, at desktop, tablet or phone width. Show it to others on your Wi-Fi or with a link.

</td>
</tr>
<tr>
<td valign="top">

### Start from Chrome

Take a screenshot of any page and send it with a brief. Or scan what the eye meets first, try the fixes on the page, then send them.

</td>
<td valign="top">

### Yours to set up

Ten themes, a logo and accent to pick, sounds, what has to ask first, and a Discord status if you want one.

</td>
</tr>
</table>

<sub>The film and the pictures show the real app with an invented project.</sub>

## Keep it working when your computer is off

*Optional, beta.* Put Luma on a Linux server of your own and agents carry on there. You review and approve from your phone, and **Sync all** brings the projects on both sides together. Only your own devices can open it, through Tailscale.

It takes a server and a handful of terminal commands: [Luma on your own server](docs/SERVER.md). No server? You miss nothing, everything above works on one computer.

## Install

You need:

- Windows 10 or 11, 64-bit, with about 2 GB of free space
- [Node.js](https://nodejs.org/en/download) 22.12 or newer (check with `node --version`)
- Claude, Gemini or both. For Claude: a paid plan or an Anthropic API key. For Gemini: the [Antigravity CLI](https://antigravity.google/docs/cli/install) and a Google account

**1. Download.** Open [the latest release](https://github.com/Nicolaas0/luma-deck/releases/latest) and take `luma-deck-<version>.zip` under **Assets**. Right-click it, choose **Extract All**, and put the `luma-deck` folder somewhere simple such as `C:\Luma`, not inside OneDrive.

**2. Open Command Prompt in that folder.** Open the folder in Explorer (the one with `package.json` in it), click the address bar, type `cmd` and press Enter.

**3. Install and open.** This downloads a lot the first time, so give it some minutes.

```bat
npm install
npm run shortcut
npm run app
```

Luma is now in the Start menu and on the desktop too.

<details>
<summary>With Git instead of the zip</summary>

```bat
git clone https://github.com/Nicolaas0/luma-deck.git
cd luma-deck
npm install
npm run shortcut
npm run app
```

</details>

## First steps

1. **Connect Claude.** If Claude Code is already signed in on this computer, Luma finds it. If not, the setup gives you a command to copy and shows each step. Run it in your own terminal and sign in in the browser; Luma notices by itself. The same thing by hand, in the Luma folder:

   ```bat
   node_modules\@anthropic-ai\claude-agent-sdk-win32-x64\claude.exe auth login
   ```

   An API key pasted in the setup screen works as well.
2. **Connect Gemini** if you want it: the same setup has the install command for the Antigravity CLI and connects it.
3. **Pick a folder and a team.** Low budget is the cheapest start.
4. **Write a brief** and press Enter. The result arrives in the review inbox.

## Good to know

- **Agents can change files and run commands without asking.** Turn on what should ask first in **Settings > Permissions**, and keep your work in Git.
- **You pay for the usage** through your own Claude or Google account.
- **Your data stays in the `data` folder** next to the app, and the app only answers this computer unless you share a page or [open it from your own devices](docs/SERVER.md) yourself. Prompts and the files an agent reads do go to Claude or Gemini.
- Luma is a personal project, not a product of Anthropic or Google.

## If something goes wrong

| What you see | What to do |
|---|---|
| `running scripts is disabled on this system` | You are in PowerShell. Use Command Prompt, or type `npm.cmd` instead of `npm` |
| `'node' is not recognized` | Install Node.js, then open a new Command Prompt |
| The window does not open | Run `npm run web` to use Luma in a browser window. Details are in `data\app.log` and `data\server.log` |
| Claude is not connected | Run the `auth login` line above, then **Check again** |

## Updating

When a new version is out, **Update to …** appears at the bottom right of Luma. It downloads while you work, then **Restart to update** swaps it in and opens Luma again. If the new version does not start, the old one comes back. Your `data` folder is not touched.

This works for the zip and for a Git clone on `main`, without signing in to GitHub. When Luma does not open, quit it and run `npm run update` in its folder.

**From 0.1.1 or older,** which have no Update button, once by hand: quit Luma from its tray icon, extract the new version into a new folder, copy your `data` folder into it, then do step 3 again there.

## More

[**Full guide**](docs/GUIDE.md): every feature, the settings, how the server is protected and where the code is.

[**Luma on your own server**](docs/SERVER.md): optional, for work that goes on while your computer is off.
