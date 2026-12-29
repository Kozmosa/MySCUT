# Nightly launcher icons

This source set overrides the launcher's regular, round, and adaptive foreground
resources for the Nightly flavor. Stable continues to use the assets in `main`.
The five density buckets retain their original canvas dimensions and alpha masks.
Both the application and launcher activity labels are overridden so launchers
consistently display `启梦华工 Nightly`.

The gold variant is derived from the existing artwork: rotate blue/cyan pixels
(HSV hue 170–280 degrees, saturation at least 0.08) by -170 degrees, retaining
saturation, value, and alpha. The matching adaptive background is `#E0BF71`.

Android themed icons replace the artwork's colors with the launcher's palette.
This color-only variant therefore does not distinguish the two channels when
themed icons are enabled; the launcher labels still distinguish the channels.
The shared adaptive-icon declarations and monochrome behavior are unchanged.

Both channels use a transparent startup_icon.webp. Center the channel's existing
artwork at 108dp with a 24dp corner radius on the 288dp Android splash canvas
(324px on 864px at xxhdpi). All four corners fit inside the system mask even
when the launcher shows the unmasked drawable first.
