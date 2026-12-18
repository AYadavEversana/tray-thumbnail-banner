# Install "Tray Thumbnail Downloader – Designer" (Chrome or Edge)

You add this folder to Chrome once. It takes about 2 minutes.

## 1. Unzip
- Save the zip somewhere permanent, for example `Documents/Extensions/`.
- Unzip it (double-click on Mac, or right-click → Extract All on Windows).
- Don't delete the unzipped folder. Chrome reads the extension from it.

## 2. Add it to Chrome
1. Open a new tab and go to `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode** (top-right switch).
3. Click **Load unpacked**.
4. Select the unzipped folder, the one that contains `manifest.json`.
5. "Tray Thumbnail Downloader – Designer" now appears in the list.
   ![Chrome extensions page with Developer mode on, the Load unpacked button and the extension card](images/1-extensions-page.png)

## 3. Only if you open viewer pages from your computer (`file://…`)
- On the extension's card click **Details**.
- Turn on **Allow access to file URLs**.
- Not needed for pages opened from a website.
   ![The Allow access to file URLs switch on the extension details page](images/2-file-urls.png)

## 4. Use it
1. On the ISI's page, click the **eye icon** (top right) to open the preview.
   ![The eye icon at the top right of the ISI page](images/3-eye-icon.png)
2. Wait for the previews to finish loading. A **Tray Thumbnails** panel appears at the top right.
3. Click **⬇ Download all tray** or **⬇ Download all top-to-bottom**.
   ![The Tray Thumbnails panel with the two download buttons](images/4-panel.png)
4. The images are saved to your **Downloads** folder.

## Troubleshooting
- **No panel:** refresh the page and wait a few seconds. Check the extension is switched on in `chrome://extensions`.
- **"Unable to capture…" message:** wait for the previews to load fully, then try again.
- **Updating:** unzip the new version over the old folder, then click the ⟳ reload icon on the extension's card.
- **"Disable developer mode extensions" banner at startup:** click **Keep** or close it. It appears because the extension is installed from a folder.
- **Removing it:** click **Remove** on its card in `chrome://extensions`.
