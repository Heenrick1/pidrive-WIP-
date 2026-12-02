# PiDrive

Your own tiny cloud, running on a **Raspberry Pi Zero 2 W**. The SD card is the storage.

- Reminders with notifications, file attachments, a calendar showing reminder times, and a file store.
- **Folders:** make folders, open them, and move files between them.
- **Compression:** every file is compressed (gzip) on the SD card, so more fits. You always download the normal, unpacked file.
- **Website**: open `http://<pi-ip>` in any browser.
- **Windows desktop app:** its own window, reminder pop-ups from the system tray, and **Back up all files** (see Part 4).
- **iPhone app** (iOS 12 / iPhone 6 Plus): built automatically by GitHub (see Part 3).

```
server/          the program that runs on the Pi (server.js) + the website (public/index.html); `node server/test.js` tests it
desktop/         the Windows desktop app (Electron), built automatically by GitHub
pi/pidrive.service   makes the Pi start PiDrive automatically at boot
windows/PiDrive-Windows.bat   simple Windows launcher (the desktop app replaces it)
Sources/, project.yml, .github/   the iPhone app and its automatic build
```

> **Safety:** PiDrive itself speaks plain HTTP with a password. At home that is fine. To use it from other networks, follow **Part 5** (it adds HTTPS). **Never** forward a port on your router straight to the Pi.

---

## Part 1: Set up the Pi (once)

You need: the Pi Zero 2 W, a microSD card (8 GB or more), a power supply, and your Windows PC.

### 1. Put the operating system on the SD card
1. On your PC, download and install **Raspberry Pi Imager** from <https://www.raspberrypi.com/software/>.
2. Put the SD card in your PC. Open Imager.
3. **Device**: Raspberry Pi Zero 2 W. **OS**: *Raspberry Pi OS (other)* -> **Raspberry Pi OS Lite (64-bit)**. **Storage**: your SD card.
4. Click **Next**, then **Edit Settings** (OS customisation) and fill in:
   - **Hostname**: `pidrive`
   - **Username**: `pi` and a password you will remember (this is the Pi login, not the PiDrive password)
   - **Wi-Fi**: your network name and password, and your country. The Zero 2 W only supports **2.4 GHz** Wi-Fi.
   - **Services** tab: tick **Enable SSH** (use password authentication).
5. Save, then **Yes** to write. Wait until it finishes, then put the SD card in the Pi and plug in power.
6. Wait about 2 minutes for the first boot.

### 2. Log into the Pi from Windows
1. Press the Windows key, type `PowerShell`, press Enter.
2. Type this and press Enter:
   ```
   ssh pi@pidrive.local
   ```
   (Use the username you chose in Imager instead of `pi` if it's different.)
3. Type `yes` if asked about a fingerprint, then your Pi password (typing shows nothing; that is normal).
4. If `pidrive.local` is not found, find the Pi's IP in your router's device list and use `ssh pi@<that-ip>`.

You are now typing commands on the Pi.

### 3. Install and start PiDrive
Run these one at a time:

```
sudo apt update
sudo apt install -y nodejs git
git clone https://github.com/Heenrick1/pidrive-WIP-.git pidrive
```

Set your PiDrive password (replace `MySecretPass` with your own, no spaces or quotes):

```
sed -i 's/PASSWORD=changeme/PASSWORD=MySecretPass/' pidrive/pi/pidrive.service
```

Install and start it:

```
sudo cp pidrive/pi/pidrive.service /etc/systemd/system/
sudo systemctl enable --now pidrive
```

Check it is running (look for `active (running)`; press `q` to leave):

```
systemctl status pidrive
```

> **Not using the username `pi`?** (For example `heenrick`.) Run these two commands **before** the `cp` line above, using your own username:
> ```
> sed -i 's/User=pi/User=YOURNAME/' pidrive/pi/pidrive.service
> sed -i 's#/home/pi/#/home/YOURNAME/#g' pidrive/pi/pidrive.service
> ```
> Then check the file with `cat pidrive/pi/pidrive.service` before starting the service.

### 4. Give the Pi a fixed address
Log into your router (often `192.168.1.1`), find the Pi (`pidrive`) in the connected devices, and set a **DHCP reservation** so its IP never changes. Write the IP down; below it is called `<pi-ip>`.

### 5. Try it
On any device on your Wi-Fi, open `http://<pi-ip>/` (or `http://pidrive.local/`). Username: anything. Password: the one you set.

Your data lives on the SD card in `/home/pi/pidrive-data` (`files/` and `reminders.json`). Back this folder up now and then.

### Updating later
When there is a new version (for example folders and compression), log into the Pi and run:
```
cd ~/pidrive && git pull && sudo systemctl restart pidrive
```
Your files and reminders are kept. Files uploaded before the update still work; they just aren't compressed until you upload them again.
Changed the password? Edit `/etc/systemd/system/pidrive.service`, then `sudo systemctl daemon-reload && sudo systemctl restart pidrive`.

---

## Part 2: Website
Open `http://<pi-ip>/`. Tabs: **Reminders**, **Calendar** (month grid with times), **Files**. Keep the page open to get banner alerts.

**New look:** click **Try the new look** at the top of the page (or open `http://<pi-ip>/drive`) for a cloud-drive style layout: a sidebar (My files, Photos, Reminders, Calendar), a toolbar (New, Upload, Download, Move to, Rename, Delete), list or tile view, search across all folders, photo thumbnails, and a storage meter. You can drag files from your computer onto the page to upload them, and drag items onto a folder to move them. Click **Classic view** in the top bar to go back. The page remembers which one you used last.

**Calendar events:** open the **Calendar** tab and either click a day, or use **Add event** / **New event**. Give it a title and a start time, plus an optional end time, or tick **All day**. It appears on the calendar straight away, and you get an alert at the start time (all-day events alert at 9:00 that morning). Click an event to see it or delete it. The same events appear in the iPhone app's Calendar tab (use its **+** button to add one there) and in the `/calendar.ics` feed for your phone's Calendar app. Events and reminders are the same thing underneath, so reminders also show on the calendar.

**Classic Files tab:** click a folder to open it. The path at the top (`Files / Photos / 2026`) is clickable to go back. **New folder** creates a folder where you are. **Upload here** puts files in the folder you are looking at. **Move** asks for a folder path such as `Photos/2026` (empty means the top folder; it is created if needed). Each file shows its size and how much space compression saved. **Deleting a folder deletes everything inside it**, and asks first. On an iPhone you can do Share -> Add to Home Screen.

**Alerts when nothing is open (iPhone):** iOS 12 has no web push, so also subscribe the built-in Calendar:
Settings -> Passwords & Accounts -> Add Account -> Other -> Add Subscribed Calendar -> `http://<pi-ip>/calendar.ics` (username anything, your password).

## Part 3: iPhone app
1. On GitHub: **Actions** tab -> latest **Build IPA** run -> download artifact **PiDrive-ipa**, unzip to get `PiDrive.ipa`.
2. Install **Sideloadly** on Windows (and iTunes from apple.com, not the Microsoft Store). Plug in the iPhone, drag in `PiDrive.ipa`, sign in with your Apple ID.
3. On the phone: Settings -> General -> Profiles & Device Management -> trust your Apple ID.
4. Open PiDrive -> **Settings** tab -> enter `http://<pi-ip>` and your password -> **Save & connect**.

Free Apple ID apps expire after **7 days**; re-install with Sideloadly (or use AltStore to refresh automatically).

## Part 4: Windows desktop app
1. On GitHub: **Actions** tab -> latest **Build Windows desktop app** run -> download the artifact **PiDrive-Desktop**, unzip it to get `PiDrive-Desktop.exe`. Put it anywhere (for example your Desktop) and double-click it. No install needed.
   - Windows may say "Windows protected your PC" because the app isn't signed. Click **More info** -> **Run anyway**.
2. The first time, the **Settings** window opens. Enter the Pi address (`http://pidrive.local` or `http://192.168.12.22`) and your PiDrive password, then **Save & connect**.
3. The app shows your PiDrive website in its own window. You are logged in automatically.
4. **Reminder pop-ups:** closing the window sends the app to the system tray (bottom-right, near the clock), where it keeps checking for reminders and shows Windows notifications. To really quit: right-click the tray icon -> **Quit**. Tick **File -> Start with Windows** so it is always running.
5. **Backup:** **File -> Back up all files...** (or `Ctrl+B`), choose a folder on your PC, and click **Start backup**.
   - It copies every file in its folders, unpacked and ready to open, plus `reminders.json` and `calendar.ics`.
   - Run it again whenever you like: files already backed up are skipped, so later backups are quick.
   - It never deletes anything from your backup folder, so a file you delete from the Pi stays in the backup.
   - Keep the backup folder somewhere other than the Pi's SD card, for example your PC or an external drive.

The old `windows/PiDrive-Windows.bat` still works if you only want the website in an app window.

## Notes
- The **iPhone app** shows only the top folder's files for now. Folders are visible and usable from the website and the Windows app. Files you upload from the phone go in the top folder and are compressed like all the others.
- The largest single file is about 3.7 GB (change with `MAX_UPLOAD`). Compression helps most with documents and text; photos, videos and zip files are already compressed, so they shrink little.
- Compressing uses the Pi's processor, so big uploads are slower than on a computer. That is normal for a Zero 2 W.

## Part 5: Use PiDrive away from home (Tailscale Funnel)

At home the Pi's address (`192.168.12.22`) only works on your own Wi-Fi. This gives it a normal web address with HTTPS (the padlock) that works from any network: phone data, work, anywhere. It needs no router settings and no domain name, and it is free.

1. **Pick a long password first.** Anyone on the internet can then reach the login page, so the password is your only protection. Use 12 or more characters, for example three or four random words. Change it on the Pi with `sudo nano /etc/systemd/system/pidrive.service` (edit the `PASSWORD=` line), then `sudo systemctl daemon-reload && sudo systemctl restart pidrive`. After 10 wrong passwords in a row, PiDrive blocks that address for 10 minutes.
2. **Make a free Tailscale account** at <https://login.tailscale.com> (sign in with Google, Microsoft, Apple or GitHub).
3. **Install Tailscale on the Pi.** Log in to the Pi (`ssh heenrick@192.168.12.22`), then run these one at a time:
   ```
   curl -fsSL https://tailscale.com/install.sh | sh
   ```
   ```
   sudo tailscale up
   ```
   The second command prints a web link. Open it on your PC, log in, and approve the Pi.
4. **Turn on HTTPS for your account.** Open <https://login.tailscale.com/admin/dns>, make sure **MagicDNS** is on, and under **HTTPS Certificates** click **Enable HTTPS**.
5. **Turn on Funnel.** On the Pi run:
   ```
   sudo tailscale funnel --bg 80
   ```
   The first time, it may print a link saying Funnel is not enabled. Open the link, approve it, then run the same command again.
6. **Find your address:**
   ```
   tailscale funnel status
   ```
   It shows something like `https://pidrive.tail1234.ts.net/`. That is your PiDrive address from anywhere. Test it on your phone with Wi-Fi turned off.
7. **Use it everywhere.** In the Windows app (**File -> Settings**) and the iPhone app (**Settings** tab) replace `http://192.168.12.22` with the new `https://...ts.net` address. The website works by just opening the address. You can keep using the old address at home if you like.

Good to know:
- Funnel keeps running by itself after a reboot.
- Uploads from outside your home go through your home internet's upload speed, so big files are slow.
- Tailscale limits Funnel's bandwidth. That is fine for documents, photos and reminders, but not for streaming video.
- Tailscale also has a private mode (your own devices only, nothing public), but its iPhone app needs a newer iOS than the iPhone 6 Plus has, so Funnel is the practical choice for your phone.
- To switch it off at any time: `sudo tailscale funnel reset`.

## Troubleshooting
- Page won't load: `systemctl status pidrive`, and logs with `journalctl -u pidrive -n 30`.
- Wrong password loop: the password is the `PASSWORD=` value in `/etc/systemd/system/pidrive.service`.
- Running it on your PC to test: `PASSWORD=test STORAGE=./data PORT=8080 node server/server.js`, then open <http://localhost:8080>.
