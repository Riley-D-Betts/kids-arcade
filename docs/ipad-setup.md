# Setting up the iPad

Do these in order. Step 4 is the one everybody skips and it is the one that
makes offline work.

## 1. Install it

1. Open `https://arcade.example.com` in **Safari**. Not Chrome — only Safari can
   add a real home-screen web app on iOS.
2. A card appears explaining what to do. Tap the **Share** button in the toolbar
   at the top of the screen, then **Add to Home Screen**, then **Add**.
3. Check the icon is three coloured balls on a light blue square. A white or
   grey square means the icons did not load — check the deploy.

## 2. Populate the offline cache — do not skip this

**Launch Arcade from its new home-screen icon, while on Wi-Fi, and wait for the
yellow bar at the bottom to fill and disappear.**

An iOS home-screen app has its own private storage, separate from Safari's.
Nothing downloaded during the Safari visit in step 1 carries over. This first
launch from the icon is what actually downloads the games.

Until you have done this, Arcade will show a blank screen with no internet.

## 3. Confirm it works offline

1. Turn on Airplane Mode.
2. Force-quit Arcade — swipe up from the bottom and flick the Arcade card away.
   Going to the home screen is not enough.
3. Launch it again from the icon.

It should open normally. If it does, you are done with the risky part.

## 4. Lock the tablet down

In this order:

1. **Rotation lock** — hold the iPad in landscape, swipe down from the top-right
   for Control Centre, tap the padlock-with-arrow icon.
2. **Settings → Display & Brightness → Auto-Lock → Never** so it does not sleep
   mid-game.
3. **Settings → Accessibility → Guided Access → On.** Set a passcode you will
   remember and the child will not guess.
4. Open Arcade, then **triple-click the side/home button** to start Guided
   Access. Before tapping Start, open **Options** and set:
   - **Motion → OFF** ← this is what actually pins the orientation. Guided
     Access does not lock rotation on its own, and neither does the app's
     manifest; iOS ignores `orientation` for web apps.
   - **Touch → ON** (obviously)
   - **Volume Buttons → ON** so you can turn it down without leaving
   - Do **not** draw any disabled screen regions.

To get out: triple-click again and enter the passcode.

## 5. The parent menu

Hold **three fingers** anywhere on the screen for about 1.2 seconds. A ring
fills to show it is working, then the menu opens. It has mute, a quality
override, and a reset that clears everything and re-downloads.

Three stationary contacts is a gesture small children essentially never produce
by accident, and it needs no on-screen hot zone — an invisible strip at the top
of the screen would break "tap anywhere on the sky" in Balloon Pop and
Fireworks.

## 6. Updating

Deploy the new build, then on the tablet: launch Arcade on Wi-Fi, leave it open
for about five seconds, force-quit it, and launch again. The build id in the
parent menu should have changed.

If it has not, see the troubleshooting list at the end of `cloudflare.md`.
