# DR Groot Studio

Windows x64 local video editor and Telegram workflow. Each installation connects its own accounts and keeps media and settings on that PC. Models and third-party runtimes are downloaded from the listed official sources; their licenses apply.

## Install
Download DR-Groot-Studio-Setup.exe from Releases. Setup reads Windows, CPU, RAM, graphics and disk space before installing missing components. At least 16 GB RAM is needed for this model setup; 32 GB and a compatible NVIDIA GPU are recommended. CPU processing may be slow. Leave the Dub Studio window open while setup runs. Do not start its separate model downloads manually.

## Posting and storage safeguards
Different videos keep a minimum two-hour posting gap. Conflicting requests move to the next available slot; the same video may publish to several destinations together. Only app-managed publishing records can be checked. Existing provider schedules are not silently replaced.

If no narrator is confidently identified, the editor prepares a branded original-audio preview first, then offers narration edits. Explicit speech selections and genuine processing failures are never silently bypassed.

System & storage includes an optional Delete local media after publication setting. It removes local originals, edited exports, audio intermediates and versions only after every selected destination confirms publication of the current approval. Captions, post links, fingerprints and history remain. Unposted edits, active work, pending and failed destinations are protected. Exclusive Dub Studio project copies are also removed through its supported API; shared projects are retained. Re-upload the source to edit a cleaned video again. This option defaults off on a new installation.

## Easier review and recovery
Edit uses Tell the editor, Narration, and Picture & timing shortcuts. Failed requests show a specific next action in the video review, with technical details collapsed. Keep this video saves immediately; optional media backup is verified by SHA-256 before cleanup can continue. Account checks distinguish known expiry, provider-reported limits and unknown allowance. Available destinations continue while a blocked destination is held; recovery never repeats a successful destination.

Progress shows ranges based on comparable completed jobs and says unknown when there is insufficient evidence or a render is taking longer. Download redacted diagnostics from Help or System & storage; that export excludes media, account tokens, prompts, identifiers and personal paths. A settings backup is a different file and should remain private.

## Permanent dashboard shortcut
An optional free GitHub Pages shortcut can point to the current authenticated Cloudflare address. It publishes only the protected URL and update time, requires existing GitHub repository access on the PC, and keeps the dashboard login enabled. The shortcut is a bookmark; the browser still opens the current tunnel hostname. A permanent tunnel hostname needs a domain and its account setup. This configuration is per-installation and is not bundled with friends' copies.

## Mixed publishing connections
In Accounts, choose Direct YouTube account for new approvals while Instagram and TikTok continue through Buffer. Existing accepted, scheduled or uncertain requests keep their original provider to prevent duplicates. Direct YouTube uploads use the connected channel and require the PC on at the posting time. Approval and two-hour spacing are shared across destinations; originals and finals are cleaned only after all real provider results confirm publication. Provider limits still apply.

## Release authenticity and compatibility
GitHub releases include signed build provenance for the EXE and ZIP. Verify with gh attestation verify FILE --repo REPOSITORY. This proves the GitHub build identity; it is separate from Windows publisher trust. Windows Authenticode signing is supported when a trusted certificate is configured with repository secrets STUDIO_CODESIGN_PFX_BASE64 and STUDIO_CODESIGN_PASSWORD. Without one the release explicitly reports NotSigned. Setup checks do not disable Windows protections or create a self-signed trusted publisher.

The release runs Windows Server 2022/Node 22 and Windows Server 2025/Node 24 compatibility jobs plus Windows PowerShell startup tests. These hosted checks do not establish GPU/model performance or successful installation on a particular friend's physical PC. Run Check Setup.cmd there before starting large downloads.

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
