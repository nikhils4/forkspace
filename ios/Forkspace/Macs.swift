import SwiftUI

/// Every Mac this phone is paired with, kept apart. Each has its own link and key; the app shows one
/// at a time, and you switch on the home screen. All of them stay connected while the app is open, so
/// an agent that needs you on the other Mac still shows a banner.
@MainActor @Observable
final class Macs {
    static weak var shared: Macs?

    private(set) var links: [Link] = []
    /// The Mac you're looking at. With none paired, a new link waiting to pair.
    private(set) var active: Link

    init() {
        let all = Keychain.loadAll().map { Link(pairing: $0) }
        let saved = UserDefaults.standard.string(forKey: "activeMac")
        links = all
        active = all.first { $0.room == saved } ?? all.first ?? Link()
        for l in all { watch(l) }
        watch(active)
        Macs.shared = self
    }

    /// More than one Mac: the home screen shows which one, and a switcher.
    var many: Bool { links.count > 1 }
    /// Agents waiting on you across every Mac (the app icon's badge).
    var needsTotal: Int { links.reduce(0) { $0 + $1.needsCount } }

    func show(_ l: Link) {
        guard l !== active, links.contains(where: { $0 === l }) else { return }
        hide(active)
        active = l
        UserDefaults.standard.set(l.room, forKey: "activeMac")
    }

    func show(room: String) {
        if let l = links.first(where: { $0.room == room }) { show(l) }
    }

    /// A new link, for Pair another Mac. It joins the list once it pairs.
    func newLink() -> Link {
        let l = Link()
        l.pushToken = Push.token
        watch(l)
        return l
    }

    private func watch(_ l: Link) {
        l.onGone = { [weak self, weak l] in
            guard let self, let l else { return }
            self.gone(l)
        }
        l.onPaired = { [weak self, weak l] in
            guard let self, let l else { return }
            self.added(l)
        }
    }

    /// A link that just paired joins the list and is shown. The same Mac paired again replaces its old link.
    private func added(_ l: Link) {
        guard let room = l.room else { return }
        for old in links where old.room == room && old !== l {
            if let n = old.pairing?.nick { l.nickname(n) }
            old.onGone = nil
            old.disconnect()
        }
        links.removeAll { $0.room == room && $0 !== l }
        if !links.contains(where: { $0 === l }) { links.append(l) }
        if active !== l { hide(active) }
        active = l
        UserDefaults.standard.set(room, forKey: "activeMac")
    }

    private func gone(_ l: Link) {
        links.removeAll { $0 === l }
        guard l === active else {
            // A Mac you weren't looking at removed this phone: say so on the one you are.
            if let t = l.toast {
                active.toastError = l.toastError
                active.toast = t
            }
            return
        }
        // Show the next Mac, carrying over what the removed one had to say.
        let next = links.first { $0.status == .online } ?? links.first ?? newLink()
        next.toast = l.toast
        next.toastError = l.toastError
        active = next
        UserDefaults.standard.set(next.room, forKey: "activeMac")
    }

    /// The Mac going off screen stops following the agent that was open, so its alerts come back.
    private func hide(_ l: Link) { l.watch(nil) }

    /// Notification settings go to every Mac, not only the one on screen.
    func refreshPrefs() {
        for l in links { l.refreshPrefs() }
    }

    func connectAll() {
        for l in links { l.connect() }
    }

    func disconnectAll() {
        for l in links { l.disconnect() }
    }

    func setPushToken(_ t: String) {
        Push.token = t
        for l in links { l.pushToken = t }
        active.pushToken = t
    }

    /// The banner to show: the open Mac's first, then any other Mac's (it says which Mac).
    var banner: (link: Link, alert: Alert)? {
        if let a = active.alert { return (active, a) }
        for l in links where l !== active { if let a = l.alert { return (l, a) } }
        return nil
    }
}
