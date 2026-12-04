#!/bin/sh
# Builds the Mac app's program (Apple silicon + Intel) into mac/Forkspace. Needs Xcode's command
# line tools. The built file is checked in, so installing the app never needs a compiler.
set -e
cd "$(dirname "$0")"
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -target "$arch-apple-macos13.0" -o "/tmp/forkspace-mac-$arch" Forkspace.swift
done
lipo -create -output Forkspace /tmp/forkspace-mac-arm64 /tmp/forkspace-mac-x86_64
rm -f /tmp/forkspace-mac-arm64 /tmp/forkspace-mac-x86_64
echo "Built mac/Forkspace"
