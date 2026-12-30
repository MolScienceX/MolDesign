#!/usr/bin/env bash
# Called with the package version and the isolated electron-builder output.
set -euo pipefail
umask 022
version=$1
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
cd "$2"
out=$PWD
name="MolDesign-$version-linux-x64"
deb="moldesign_${version}_amd64.deb"
work=$(mktemp -d /tmp/moldesign-build.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
root="$work/deb"
app="$root/opt/moldesign"
mkdir -p "$app"
tar -C linux-unpacked --exclude=./resources/default_app.asar --exclude=./resources/app-update.yml -cf - . | tar -C "$app" -xf -
for f in moldesign chrome-sandbox chrome_crashpad_handler resources/{app.asar,icon.png,MolSpect-NMR-offline.zip,licenses/NOTICE.txt}; do
  test -s "$app/$f"
done
if find "$app" \( -type l -o -iname '*.exe' -o -iname '*.dll' \) -print -quit | grep -q .; then
  echo 'Unexpected link or Windows binary in Linux package' >&2
  exit 1
fi
find "$app" -type d -exec chmod 0755 {} +
find "$app" -type f -exec chmod 0644 {} +
chmod 0755 "$app"/{moldesign,chrome_crashpad_handler,chrome-sandbox}

# A user-extracted archive relies on the kernel's unprivileged user namespaces.
tar -C "$root/opt" --owner=0 --group=0 --numeric-owner --transform="s/^moldesign/$name/" -czf "$work/$name.tar.gz" moldesign

# The system package also supports Chromium's root-owned sandbox helper.
chmod 4755 "$app/chrome-sandbox"
share="$root/usr/share"
mkdir -p "$root/DEBIAN" "$root/usr/bin" "$share"/{applications,mime/packages,icons/hicolor/256x256/apps}
ln -s /opt/moldesign/moldesign "$root/usr/bin/moldesign"
install -m 0644 "$app/resources/icon.png" "$share/icons/hicolor/256x256/apps/moldesign.png"
cat > "$share/applications/moldesign.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=MolDesign
Name[zh_CN]=分子设计
Comment=Draw and edit molecular structures
Comment[zh_CN]=绘制和编辑分子结构
Exec=/opt/moldesign/moldesign %f
Icon=moldesign
Terminal=false
Categories=Science;Chemistry;
MimeType=application/x-moldesign;chemical/x-mdl-molfile;
EOF
cat > "$share/mime/packages/moldesign.xml" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-moldesign">
    <comment>MolDesign document</comment>
    <comment xml:lang="zh_CN">分子设计文档</comment>
    <glob pattern="*.mold"/>
  </mime-type>
  <mime-type type="chemical/x-mdl-molfile">
    <comment>MOL chemical structure</comment>
    <glob pattern="*.mol"/>
  </mime-type>
</mime-info>
EOF
cat > "$root/DEBIAN/control" <<EOF
Package: moldesign
Version: $version
Architecture: amd64
Maintainer: MolDesign contributors
Section: science
Priority: optional
Installed-Size: $(du -sk "$root" | cut -f1)
Depends: libc6 (>= 2.31), libgtk-3-0 | libgtk-3-0t64, libnotify4, libnss3, libxss1, libxtst6, libatspi2.0-0 | libatspi2.0-0t64, libuuid1, libsecret-1-0, libasound2 | libasound2t64, libgbm1, libx11-xcb1, libxkbcommon0, libcups2 | libcups2t64, libdrm2, xdg-utils, shared-mime-info
Recommends: fonts-noto-cjk
Description: MolDesign molecular structure editor
 Desktop molecular drawing, local chemical analysis and document export.
EOF
dpkg-deb --build --root-owner-group -Zxz -z2 "$root" "$work/$deb"
cd "$work"
sha256sum "$deb" "$name.tar.gz" > SHA256SUMS
cp "$deb" "$name.tar.gz" SHA256SUMS "$out/"
cd "$out"
sha256sum -c SHA256SUMS
