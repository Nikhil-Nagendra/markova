# Installing Markova

Markova is free and open source. Its builds are not signed by a verified publisher (that costs money), so macOS and Windows warn you the first time you open it. You only need to do this once.

Download only from this repository's [Releases page](https://github.com/Nikhil-Nagendra/markova/releases/latest). `SHA256SUMS.txt` there lists the checksum of each file.

## macOS

With [Homebrew](https://brew.sh), run these two commands, then start from step 2:

```sh
brew tap nikhil-nagendra/markova https://github.com/Nikhil-Nagendra/markova
brew install --cask nikhil-nagendra/markova/markova
```

To update later: `brew upgrade --cask markova`.

1. Open the `.dmg`, click **Agree** on the MIT license, then drag **Markova** into **Applications**.
2. Open Markova. macOS blocks it. Click **Done**, not the blue **Move to Bin** (or **Move to Trash**) button: that button deletes the app. If you already clicked it, install again.

   <img src="img/mac-1-blocked.png" alt="macOS warning: click Done on the left, not the blue Move to Bin button" width="270">

3. Open **System Settings > Privacy & Security**, scroll down to **Security** and click **Open Anyway**. Confirm with your password or Touch ID.

   ![Privacy and Security: click Open Anyway](img/mac-2-open-anyway.svg)

On macOS 14 and earlier you can instead right-click the app and choose **Open**.

**If macOS says the app "is damaged"**, run this in Terminal, then open it again. It removes the download flag from Markova only:

```sh
xattr -dr com.apple.quarantine /Applications/Markova.app
```

## Windows

1. Run the `.exe` installer (or the `.msi`).
2. In the blue window, click **More info**.

   ![SmartScreen: click More info](img/win-1-more-info.svg)

3. Click **Run anyway**.

   ![SmartScreen: click Run anyway](img/win-2-run-anyway.svg)

If your browser holds back the download, choose **Keep** in its downloads list. Work or school computers may not allow unsigned apps at all.

## Prefer not to trust a download?

[Build it from source](../README.md#build-from-source).
