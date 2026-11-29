# PiDrive

Your own tiny cloud, running on a **Raspberry Pi Zero 2 W**. The SD card is the storage.

- Reminders with notifications, file attachments, a calendar showing reminder times, and a file store.
- **Website**: open `http://<pi-ip>` in any browser.
- **iPhone app** (iOS 12 / iPhone 6 Plus): built automatically by GitHub (see Part 3).
- **Windows**: a launcher that opens the site as an app window (see Part 4).

```
server/          the program that runs on the Pi (server.js) + the website (public/index.html)
pi/pidrive.service   makes the Pi start PiDrive automatically at boot
windows/PiDrive-Windows.bat   Windows launcher
Sources/, project.yml, .github/   the iPhone app and its automatic build
```

> **Safety:** PiDrive uses plain HTTP with a password. Use it **only on your home Wi-Fi**. Never expose it to the internet.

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
```
cd ~/pidrive && git pull && sudo systemctl restart pidrive
```
Changed the password? Edit `/etc/systemd/system/pidrive.service`, then `sudo systemctl daemon-reload && sudo systemctl restart pidrive`.

---

## Part 2: Website
Open `http://<pi-ip>/`. Tabs: **Reminders**, **Calendar** (month grid with times), **Files**. Keep the page open to get banner alerts. On an iPhone you can do Share -> Add to Home Screen.

**Alerts when nothing is open (iPhone):** iOS 12 has no web push, so also subscribe the built-in Calendar:
Settings -> Passwords & Accounts -> Add Account -> Other -> Add Subscribed Calendar -> `http://<pi-ip>/calendar.ics` (username anything, your password).

## Part 3: iPhone app
1. On GitHub: **Actions** tab -> latest **Build IPA** run -> download artifact **PiDrive-ipa**, unzip to get `PiDrive.ipa`.
2. Install **Sideloadly** on Windows (and iTunes from apple.com, not the Microsoft Store). Plug in the iPhone, drag in `PiDrive.ipa`, sign in with your Apple ID.
3. On the phone: Settings -> General -> Profiles & Device Management -> trust your Apple ID.
4. Open PiDrive -> **Settings** tab -> enter `http://<pi-ip>` and your password -> **Save & connect**.

Free Apple ID apps expire after **7 days**; re-install with Sideloadly (or use AltStore to refresh automatically).

## Part 4: Windows
Right-click `windows/PiDrive-Windows.bat` -> Edit, change `192.168.1.50` to `<pi-ip>`, save, double-click. It needs Microsoft Edge. Put a shortcut in `shell:startup` to open it at login. Alerts only appear while its window is open.

## Troubleshooting
- Page won't load: `systemctl status pidrive`, and logs with `journalctl -u pidrive -n 30`.
- Wrong password loop: the password is the `PASSWORD=` value in `/etc/systemd/system/pidrive.service`.
- Running it on your PC to test: `PASSWORD=test STORAGE=./data PORT=8080 node server/server.js`, then open <http://localhost:8080>.
