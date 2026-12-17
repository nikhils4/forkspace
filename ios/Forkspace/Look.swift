import SwiftUI
import UIKit
import CoreText

// How the app looks: the desktop's themes, its fonts (Geist for text, JetBrains Mono for code),
// a text size and an accent. Kept on this phone. Every colour and font in the app comes from here,
// so changing a setting changes every screen at once.

struct Theme: Identifiable, Hashable {
    let id: String
    let label: String
    let note: String
    let dark: Bool
    /// core, dev or mood, like the desktop's theme studio.
    let group: String
    /// Page, panel, raised, border, text, dim text, accent, added, removed, then code: keyword,
    /// string, function, comment. The desktop's palette, value for value.
    let palette: [String]

    static let all: [Theme] = [
        Theme(id: "light", label: "Light", note: "Clean and bright", dark: false, group: "core", palette: ["#fbfbfa", "#fff", "#f1f1ef", "#e8e8e5", "#17181b", "#62656c", "#3d6fe0", "#17915a", "#e5484d", "#8b3fd9", "#18794e", "#2f5fd0", "#8a8fa3"]),
        Theme(id: "dark", label: "Dark", note: "Quiet graphite", dark: true, group: "core", palette: ["#0a0a0c", "#17181b", "#202125", "#26282d", "#f3f3f4", "#8a8e96", "#6e9bff", "#3fb67f", "#ff6b6b", "#c792ea", "#a5d6a7", "#82aaff", "#676e95"]),
        Theme(id: "frost", label: "Frost", note: "Arctic slate, frosted blue", dark: true, group: "dev", palette: ["#242933", "#2e3440", "#3b4252", "rgba(216,222,233, 0.12)", "#eceff4", "#a7b1c2", "#88c0d0", "#a3be8c", "#bf616a", "#81a1c1", "#a3be8c", "#88c0d0", "#616e88"]),
        Theme(id: "mocha", label: "Mocha", note: "Soft pastels on deep plum", dark: true, group: "dev", palette: ["#181825", "#1e1e2e", "#262637", "rgba(205,214,244, 0.12)", "#cdd6f4", "#a6adc8", "#cba6f7", "#a6e3a1", "#f38ba8", "#cba6f7", "#a6e3a1", "#89b4fa", "#6c7086"]),
        Theme(id: "harbor", label: "Harbor", note: "Night city blues", dark: true, group: "dev", palette: ["#16161e", "#1a1b26", "#222436", "rgba(169,177,214, 0.12)", "#c0caf5", "#9aa5ce", "#7aa2f7", "#9ece6a", "#f7768e", "#bb9af7", "#9ece6a", "#7aa2f7", "#565f89"]),
        Theme(id: "vamp", label: "Vamp", note: "Purple and pink, after dark", dark: true, group: "dev", palette: ["#1e1f29", "#282a36", "#313442", "rgba(248,248,242, 0.12)", "#f8f8f2", "#b6b9cc", "#bd93f9", "#50fa7b", "#ff5555", "#ff79c6", "#f1fa8c", "#50fa7b", "#6272a4"]),
        Theme(id: "retro", label: "Retro", note: "Warm, groovy, easy on the eyes", dark: true, group: "dev", palette: ["#1d2021", "#282828", "#32302f", "rgba(235,219,178, 0.12)", "#ebdbb2", "#bdae93", "#fabd2f", "#b8bb26", "#fb4934", "#fb4934", "#b8bb26", "#fabd2f", "#7c6f64"]),
        Theme(id: "ink", label: "Ink", note: "True black, high contrast", dark: true, group: "dev", palette: ["#000000", "#0b0b0b", "#161616", "rgba(255,255,255, 0.18000000000000002)", "#ffffff", "#c8c8c8", "#4da3ff", "#3ddc84", "#ff5c5c", "#ff7ab6", "#7ee787", "#79c0ff", "#8b949e"]),
        Theme(id: "solar", label: "Solar", note: "Warm beige, calm accents", dark: false, group: "dev", palette: ["#fdf6e3", "#fffbef", "#eee8d5", "rgba(88,110,117, 0.18000000000000002)", "#073642", "#586e75", "#268bd2", "#859900", "#dc322f", "#859900", "#2aa198", "#268bd2", "#93a1a1"]),
        Theme(id: "dawn", label: "Dawn", note: "Rosy morning light", dark: false, group: "dev", palette: ["#faf4ed", "#fffaf3", "#f2e9e1", "rgba(87,82,121, 0.16)", "#575279", "#797593", "#d7827e", "#56949f", "#b4637a", "#286983", "#ea9d34", "#d7827e", "#9893a5"]),
        Theme(id: "midnight", label: "Midnight", note: "Deep blue, aurora glow", dark: true, group: "mood", palette: ["#050916", "#0c1530", "#111c3b", "rgba(120, 160, 255, 0.12)", "#e6edff", "#94a3c7", "#5ee6ff", "#3ee0a1", "#ff6b8b", "#c3a6ff", "#7ee8c4", "#5ee6ff", "#52618a"]),
        Theme(id: "neon", label: "Neon", note: "Synthwave pink and cyan", dark: true, group: "mood", palette: ["#0d0518", "#1a0b2e", "#22103a", "rgba(255, 79, 216, 0.15)", "#f6e9ff", "#b9a0d6", "#ff4fd8", "#29e7ff", "#ff5470", "#ff4fd8", "#29e7ff", "#c49bff", "#6c5590"]),
        Theme(id: "dune", label: "Dune", note: "Warm dark, amber light", dark: true, group: "mood", palette: ["#17110a", "#231a10", "#2c2115", "rgba(255, 200, 140, 0.08)", "#f3e6d4", "#b8a48c", "#ffb347", "#9ccf6a", "#f0715a", "#f0822a", "#b5cf6a", "#f3c58a", "#6f5f4c"]),
        Theme(id: "paper", label: "Paper", note: "Cream paper, red ink", dark: false, group: "mood", palette: ["#f3eee4", "#fbf8f1", "#f1ebdf", "rgba(60, 45, 25, 0.1)", "#1f1b16", "#5f564a", "#d9482b", "#3d8a4f", "#c2302a", "#a3344d", "#3d7a3a", "#2d5fa8", "#a2967f"]),
        Theme(id: "glacier", label: "Glacier", note: "Cool blue and ice", dark: false, group: "mood", palette: ["#e3edf8", "#f6faff", "#edf3f9", "rgba(20, 50, 90, 0.09)", "#0f1b2b", "#4b5d75", "#1f7ae0", "#0f9d78", "#d6334a", "#7a3fd0", "#0f7a5c", "#1f6ad6", "#8a9ab0"]),
        Theme(id: "terminal", label: "Terminal", note: "Green on black, all mono", dark: true, group: "mood", palette: ["#010401", "#030a03", "#061206", "rgba(57, 255, 122, 0.22)", "#9dfba6", "#5fd36a", "#39ff7a", "#39ff7a", "#ff5f56", "#39ff7a", "#ffd479", "#b9f7b0", "#3f8a3d"]),
    ]
    static func of(_ id: String) -> Theme { all.first { $0.id == id } ?? all[0] }
}

/// One theme's colours, ready to draw with.
struct Pal {
    let page, panel, raised, line, text, dim, accent, add, del, kw, str, fn, cm: UIColor

    init(_ t: Theme, accent override: String?) {
        let c = t.palette.map(UIColor.css)
        page = c[0]; panel = c[1]; raised = c[2]; line = c[3]; text = c[4]; dim = c[5]
        accent = override.map(UIColor.css) ?? c[6]
        add = c[7]; del = c[8]; kw = c[9]; str = c[10]; fn = c[11]; cm = c[12]
    }
}

enum TextFont: String, CaseIterable, Identifiable {
    case geist, system, mono
    var id: String { rawValue }
    var label: String { switch self { case .geist: "Geist"; case .system: "San Francisco"; case .mono: "Mono everywhere" } }
}

enum CodeFont: String, CaseIterable, Identifiable {
    case jetbrains, sfmono, menlo
    var id: String { rawValue }
    var label: String { switch self { case .jetbrains: "JetBrains Mono"; case .sfmono: "SF Mono"; case .menlo: "Menlo" } }
}

@Observable
final class Look: @unchecked Sendable {
    nonisolated(unsafe) static let shared = Look()

    /// "system" follows the iPhone between lightTheme and darkTheme. Anything else is one theme.
    var theme: String { didSet { save("look.theme", theme) } }
    var lightTheme: String { didSet { save("look.light", lightTheme) } }
    var darkTheme: String { didSet { save("look.dark", darkTheme) } }
    var text: TextFont { didSet { save("look.font", text.rawValue); Self.applyBars() } }
    var code: CodeFont { didSet { save("look.code", code.rawValue) } }
    /// 0.9, 1, 1.1 or 1.2, like the desktop's size setting.
    var scale: Double { didSet { UserDefaults.standard.set(scale, forKey: "look.scale") } }
    var accent: String? { didSet { save("look.accent", accent) } }

    static let accents: [(String?, String)] = [(nil, "Theme"), ("#3d6fe0", "Blue"), ("#e8912a", "Amber"), ("#3fb67f", "Green"), ("#c26ad8", "Violet"), ("#e0605a", "Coral"), ("#3aa9c9", "Teal"), ("#a1a1aa", "Graphite")]
    static let scales: [(Double, String)] = [(0.9, "Small"), (1, "Default"), (1.1, "Large"), (1.2, "Larger")]

    private init() {
        let d = UserDefaults.standard
        theme = d.string(forKey: "look.theme") ?? "system"
        lightTheme = d.string(forKey: "look.light") ?? "light"
        darkTheme = d.string(forKey: "look.dark") ?? "dark"
        text = TextFont(rawValue: d.string(forKey: "look.font") ?? "") ?? .geist
        code = CodeFont(rawValue: d.string(forKey: "look.code") ?? "") ?? .jetbrains
        scale = d.object(forKey: "look.scale") as? Double ?? 1
        accent = d.string(forKey: "look.accent")
    }

    private func save(_ k: String, _ v: String?) { UserDefaults.standard.set(v, forKey: k) }

    /// nil when it follows the iPhone.
    var scheme: ColorScheme? { theme == "system" ? nil : (Theme.of(theme).dark ? .dark : .light) }
    var lightPal: Pal { Pal(Theme.of(theme == "system" ? lightTheme : theme), accent: accent) }
    var darkPal: Pal { Pal(Theme.of(theme == "system" ? darkTheme : theme), accent: accent) }
    var isTerminal: Bool { theme == "terminal" || (theme == "system" && darkTheme == "terminal") }

    /// One colour that follows light and dark. Read inside a view's body so it redraws on change.
    func color(_ k: KeyPath<Pal, UIColor>) -> Color { Color(uiColor: ui(k)) }
    func ui(_ k: KeyPath<Pal, UIColor>) -> UIColor {
        let l = lightPal[keyPath: k], d = darkPal[keyPath: k]
        return UIColor { $0.userInterfaceStyle == .dark ? d : l }
    }

    // MARK: fonts

    static func registerFonts() {
        for name in ["Geist", "JetBrainsMono"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "woff2") else { continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
        applyBars()
    }

    /// Navigation titles in the app's font too. Bars made after a change pick it up.
    static func applyBars() {
        let look = Look.shared
        func f(_ size: CGFloat, _ w: UIFont.Weight) -> UIFont {
            let base: UIFont
            switch look.text {
            case .geist: base = UIFont(name: "Geist", size: size) ?? .systemFont(ofSize: size)
            case .system: base = .systemFont(ofSize: size)
            case .mono: base = UIFont(name: "JetBrains Mono", size: size * 0.86) ?? .monospacedSystemFont(ofSize: size, weight: w)
            }
            let d = base.fontDescriptor.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: w]])
            return UIFont(descriptor: d, size: base.pointSize)
        }
        let a = UINavigationBar.appearance()
        a.titleTextAttributes = [.font: f(17, .semibold)]
        a.largeTitleTextAttributes = [.font: f(34, .bold)]
        // Bars already on screen don't read the appearance again, so set theirs too.
        func walk(_ v: UIView) {
            if let bar = v as? UINavigationBar {
                bar.titleTextAttributes = (bar.titleTextAttributes ?? [:]).merging([.font: f(17, .semibold)]) { $1 }
                bar.largeTitleTextAttributes = (bar.largeTitleTextAttributes ?? [:]).merging([.font: f(34, .bold)]) { $1 }
                // SwiftUI bars carry their own appearance objects, which win over the attributes above.
                func fix(_ ap: UINavigationBarAppearance?) -> UINavigationBarAppearance? {
                    guard let ap = ap?.copy() else { return nil }
                    ap.titleTextAttributes[.font] = f(17, .semibold)
                    ap.largeTitleTextAttributes[.font] = f(34, .bold)
                    return ap
                }
                if let ap = fix(bar.standardAppearance) { bar.standardAppearance = ap }
                bar.compactAppearance = fix(bar.compactAppearance)
                bar.scrollEdgeAppearance = fix(bar.scrollEdgeAppearance)
            }
            v.subviews.forEach(walk)
        }
        for scene in UIApplication.shared.connectedScenes { (scene as? UIWindowScene)?.windows.forEach(walk) }
    }

    /// Mono as the reading font runs a step smaller than mono in code: its letters are wider.
    private var monoText: CGFloat { 0.88 }

    static let base: [Font.TextStyle: (CGFloat, UIFont.TextStyle)] = [
        .largeTitle: (34, .largeTitle), .title: (28, .title1), .title2: (22, .title2), .title3: (20, .title3),
        .headline: (17, .headline), .body: (17, .body), .callout: (16, .callout), .subheadline: (15, .subheadline),
        .footnote: (13, .footnote), .caption: (12, .caption1), .caption2: (11, .caption2),
    ]

    func size(_ s: Font.TextStyle) -> CGFloat {
        let (pt, ui) = Self.base[s] ?? (17, .body)
        return UIFontMetrics(forTextStyle: ui).scaledValue(for: pt * scale)
    }

    func font(_ s: Font.TextStyle, mono: Bool = false) -> Font {
        let size = size(s)
        let f: Font
        if mono || text == .mono || isTerminal {
            let k: CGFloat = mono ? 1 : monoText / 0.94
            switch code {
            case .jetbrains: f = .custom("JetBrains Mono", fixedSize: size * 0.94 * k)
            case .sfmono: f = .system(size: size * 0.94 * k, design: .monospaced)
            case .menlo: f = .custom("Menlo", fixedSize: size * 0.92 * k)
            }
        } else {
            f = text == .geist ? .custom("Geist", fixedSize: size) : .system(size: size)
        }
        return s == .headline ? f.weight(.semibold) : f
    }

    func uiFont(_ s: Font.TextStyle, bold: Bool = false, mono: Bool = false) -> UIFont {
        let size = size(s)
        var f: UIFont
        if mono || text == .mono || isTerminal {
            let k: CGFloat = mono ? 1 : monoText / 0.94
            switch code {
            case .jetbrains: f = UIFont(name: "JetBrains Mono", size: size * 0.94 * k) ?? .monospacedSystemFont(ofSize: size * 0.94 * k, weight: .regular)
            case .sfmono: f = .monospacedSystemFont(ofSize: size * 0.94 * k, weight: .regular)
            case .menlo: f = UIFont(name: "Menlo", size: size * 0.92 * k) ?? .monospacedSystemFont(ofSize: size * k, weight: .regular)
            }
        } else if text == .geist, let g = UIFont(name: "Geist", size: size) {
            f = g
        } else {
            f = .systemFont(ofSize: size)
        }
        if bold || s == .headline {
            let d = f.fontDescriptor.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.semibold]])
            f = UIFont(descriptor: d, size: f.pointSize)
        }
        return f
    }
}

extension Font {
    /// Text in the app's font and size.
    static func fs(_ s: Font.TextStyle) -> Font { Look.shared.font(s) }
    /// Code in the app's code font.
    static func fsMono(_ s: Font.TextStyle) -> Font { Look.shared.font(s, mono: true) }
}

extension Color {
    static var fsPage: Color { Look.shared.color(\.page) }
    static var fsPanel: Color { Look.shared.color(\.panel) }
    static var fsRaised: Color { Look.shared.color(\.raised) }
    static var fsLine: Color { Look.shared.color(\.line) }
    static var fsText: Color { Look.shared.color(\.text) }
    static var fsDim: Color { Look.shared.color(\.dim) }
    static var fsAccent: Color { Look.shared.color(\.accent) }
    static var fsAdd: Color { Look.shared.color(\.add) }
    static var fsDel: Color { Look.shared.color(\.del) }
    /// A merged pull request, GitHub's purple.
    static var fsMerged: Color { .purple }
    /// A live note's colour, by kind (the same hues as the desktop).
    static func fsNote(_ kind: String?) -> Color {
        switch kind {
        case "concept": Color(UIColor.css("#0e9f8e"))
        case "decision": Color(UIColor.css("#c27a0e"))
        case "look": Color(UIColor.css("#c2417f"))
        default: Color.fsAccent
        }
    }
}

extension UIColor {
    /// "#rgb", "#rrggbb" or "rgba(r, g, b, a)", as the desktop writes them.
    static func css(_ s: String) -> UIColor {
        let t = s.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("rgba(") {
            let n = t.dropFirst(5).dropLast().split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            guard n.count == 4 else { return .gray }
            return UIColor(red: n[0] / 255, green: n[1] / 255, blue: n[2] / 255, alpha: n[3])
        }
        var h = t.hasPrefix("#") ? String(t.dropFirst()) : t
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return .gray }
        return UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }
}

extension View {
    /// The look for a whole screen tree: colours, text colour, accent, light or dark.
    func fsLook() -> some View { modifier(LookModifier()) }
    /// A grouped list drawn in the theme's colours.
    func fsList() -> some View { scrollContentBackground(.hidden).background(Color.fsPage) }
    /// A list row (or a section of them) on the theme's panel colour.
    func fsRow() -> some View { listRowBackground(Color.fsPanel) }
    /// A tab's big title in the app's font. SwiftUI bars ignore UIKit's title fonts, so on iOS 26
    /// the large title is drawn as our own text; older versions keep the system one.
    func fsTitle(_ title: String) -> some View { navigationTitle(title).modifier(LargeTitle(text: title)) }
    /// Bars in the theme's page colour.
    func fsBars() -> some View {
        toolbarBackground(Color.fsPage, for: .navigationBar)
    }
}

private struct LargeTitle: ViewModifier {
    let text: String
    func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content.toolbar {
                ToolbarItem(placement: .largeTitle) {
                    // Shrinks before it cuts off: two Macs can differ only in the end of their names.
                    Text(text).font(.fs(.largeTitle).weight(.bold)).foregroundStyle(Color.fsText).lineLimit(1).minimumScaleFactor(0.6).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        } else {
            content
        }
    }
}

private struct LookModifier: ViewModifier {
    func body(content: Content) -> some View {
        let look = Look.shared
        content
            .font(.fs(.body))
            .foregroundStyle(Color.fsText)
            .tint(Color.fsAccent)
            .preferredColorScheme(look.scheme)
    }
}

extension ShapeStyle where Self == Color {
    static var fsPage: Color { Color.fsPage }
    static var fsPanel: Color { Color.fsPanel }
    static var fsRaised: Color { Color.fsRaised }
    static var fsLine: Color { Color.fsLine }
    static var fsText: Color { Color.fsText }
    static var fsDim: Color { Color.fsDim }
    static var fsAccent: Color { Color.fsAccent }
    static var fsAdd: Color { Color.fsAdd }
    static var fsDel: Color { Color.fsDel }
    static var fsMerged: Color { Color.fsMerged }
}
