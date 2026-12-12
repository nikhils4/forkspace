import SwiftUI

/// Settings → Appearance: the desktop's themes, drawn as little phones, plus fonts, size and accent.
struct AppearanceView: View {
    @Bindable private var look = Look.shared
    @Environment(\.colorScheme) private var scheme

    private var follow: Bool { look.theme == "system" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                preview
                section("Theme") {
                    Picker("Theme", selection: Binding(get: { follow }, set: { on in
                        look.theme = on ? "system" : (scheme == .dark ? look.darkTheme : look.lightTheme)
                    })) {
                        Text("One theme").tag(false)
                        Text("Match iPhone").tag(true)
                    }
                    .pickerStyle(.segmented)
                    if follow {
                        Text("Light: \(Theme.of(look.lightTheme).label). Dark: \(Theme.of(look.darkTheme).label). Tap a theme to use it on its side.")
                            .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                    }
                    ForEach([("core", "Forkspace"), ("dev", "Developer classics"), ("mood", "Moods")], id: \.0) { g, name in
                        VStack(alignment: .leading, spacing: 10) {
                            Text(name).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 98), spacing: 12)], spacing: 14) {
                                ForEach(Theme.all.filter { $0.group == g }) { t in card(t) }
                            }
                        }
                    }
                }
                section("Text") {
                    Picker("Font", selection: $look.text) {
                        ForEach(TextFont.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    Picker("Size", selection: $look.scale) {
                        ForEach(Look.scales, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .pickerStyle(.segmented)
                }
                section("Code") {
                    Picker("Code font", selection: $look.code) {
                        ForEach(CodeFont.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                }
                section("Accent") {
                    HStack(spacing: 12) {
                        ForEach(Look.accents, id: \.1) { hex, name in
                            Button { look.accent = hex } label: {
                                Circle()
                                    .fill(hex.map { Color(uiColor: .css($0)) } ?? Color(uiColor: Pal(Theme.of(follow ? (scheme == .dark ? look.darkTheme : look.lightTheme) : look.theme), accent: nil).accent))
                                    .frame(width: 30, height: 30)
                                    .overlay(Circle().stroke(Color.fsText, lineWidth: look.accent == hex ? 2.5 : 0).padding(-4))
                                    .overlay { if hex == nil { Image(systemName: "paintpalette.fill").font(.system(size: 11)).foregroundStyle(.white) } }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(name)
                        }
                    }
                    .padding(.vertical, 4)
                    Text("Theme uses each theme's own accent.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
                Button("Reset to the defaults") {
                    look.theme = "system"; look.lightTheme = "light"; look.darkTheme = "dark"
                    look.text = .geist; look.code = .jetbrains; look.scale = 1; look.accent = nil
                }
                .font(.fs(.subheadline))
                .frame(maxWidth: .infinity)
            }
            .padding(16)
            .padding(.bottom, 20)
        }
        .background(Color.fsPage)
        .navigationTitle("Appearance")
        .navigationBarTitleDisplayMode(.inline)
        .fsBars()
    }

    private func section<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title.uppercased()).font(.fs(.caption).weight(.semibold)).tracking(0.6).foregroundStyle(Color.fsDim)
            content()
        }
    }

    /// How a reply looks with these settings.
    private var preview: some View {
        VStack(alignment: .leading, spacing: 10) {
            YouBubble(text: "Why does the login test flake?")
            Markdown(text: "The check runs before the **redirect** lands. I wait for `/home` first now.")
            CodeBlock(code: "await page.waitForURL('/home')", lang: "ts")
            HStack {
                Spacer()
                DiffChip(add: 6, del: 2, files: 1)
            }
        }
        .padding(14)
        .background(Color.fsPage, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.fsLine))
    }

    private func on(_ t: Theme) -> Bool { follow ? (t.dark ? look.darkTheme == t.id : look.lightTheme == t.id) : look.theme == t.id }

    private func card(_ t: Theme) -> some View {
        let c = t.palette.map { Color(uiColor: .css($0)) }
        return Button {
            withAnimation(.snappy) {
                if follow { if t.dark { look.darkTheme = t.id } else { look.lightTheme = t.id } } else { look.theme = t.id }
            }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                // A tiny phone: a bubble, two lines of reply, a diff, in the theme's own colours.
                VStack(alignment: .leading, spacing: 5) {
                    HStack { Spacer(); Capsule().fill(c[6].opacity(0.3)).frame(width: 34, height: 8) }
                    Capsule().fill(c[4].opacity(0.85)).frame(width: 52, height: 5)
                    Capsule().fill(c[4].opacity(0.45)).frame(width: 40, height: 5)
                    HStack(spacing: 3) {
                        Capsule().fill(c[7]).frame(width: 16, height: 5)
                        Capsule().fill(c[8]).frame(width: 10, height: 5)
                        Spacer()
                        Circle().fill(c[6]).frame(width: 9, height: 9)
                    }
                }
                .padding(9)
                .frame(maxWidth: .infinity, minHeight: 64, alignment: .top)
                .background(c[0], in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).stroke(on(t) ? Color.fsAccent : Color.fsLine, lineWidth: on(t) ? 2.5 : 1))
                HStack(spacing: 4) {
                    Text(t.label).font(.fs(.caption).weight(on(t) ? .semibold : .regular))
                    if on(t) { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsAccent) }
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(t.label) theme, \(t.note)")
        .accessibilityAddTraits(on(t) ? .isSelected : [])
    }
}
