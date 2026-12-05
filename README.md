# DR Groot Studio

Windows x64 local video editor and Telegram workflow. Each installation connects its own accounts and keeps media and settings on that PC. Models and third-party runtimes are downloaded from the listed official sources; their licenses apply.

## Install
Download DR-Groot-Studio-Setup.exe from Releases. Setup reads Windows, CPU, RAM, graphics and disk space before installing missing components. At least 16 GB RAM is needed for this model setup; 32 GB and a compatible NVIDIA GPU are recommended. CPU processing may be slow. Leave the Dub Studio window open while setup runs. Do not start its separate model downloads manually.

## Automatic startup
Setup enables startup after Windows sign-in. The dashboard starts while local engines warm up, and stopped services recover independently. Run Enable Auto Start.cmd to repair registration, Disable Auto Start.cmd to turn it off, or Start Studio.cmd for manual launch. Stop Studio.cmd stops this copy until the next manual start or Windows sign-in. Startup details are in work/startup.log and work/startup-status.json. The PC must be on and signed in; a free temporary phone link may change after restart.

## Videos sent while the PC is off
The bot drains waiting messages after startup, saves received messages before acknowledging them, and resumes interrupted video submissions without duplicate jobs. Several links in one message are queued separately. Interrupted approval instructions are held instead of repeated. Telegram retains uncollected bot updates for at most 24 hours; if the PC is off longer, resend older links. The bot cannot retrieve arbitrary past chat history. See https://core.telegram.org/bots/api#getting-updates.

## Updates
System & storage Ã¢â€ â€™ App updates Ã¢â€ â€™ Check Ã¢â€ â€™ Download verified update Ã¢â€ â€™ Install & restart. Finish active work first. Code is backed up and personal settings, encrypted credentials, videos and history are kept. Rollback Last Update.cmd restores the previous code. These builds are not Authenticode signed; integrity checks do not establish publisher identity independently of this repository.

## Maintain a release
Commit clean source changes, then Actions Ã¢â€ â€™ Build Windows release Ã¢â€ â€™ Run workflow Ã¢â€ â€™ enter a new stable version such as 1.1.1. The workflow tests the updater, builds a clean ZIP and EXE, and creates a release. Friends need not install Git or sign in to GitHub to download a public release. Updating a Git commit alone does not create a release. Never commit runtime folders or account secrets.

## Limits and validation
A full clean-PC model download and real dubbing smoke test must be verified on the recipient PC with Validate This PC.cmd. Account sign-ins, platform access approvals, drivers and local firewall prompts may require the owner. This repository does not grant social API access to recipients; they connect their own apps/accounts. PC must remain awake for local processing and scheduled local actions. No guarantee of performance or copyright clearance.
