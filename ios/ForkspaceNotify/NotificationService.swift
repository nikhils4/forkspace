import UserNotifications

// Apple delivers "Forkspace: An agent needs you" plus a sealed blob. This opens the blob on the
// phone, with the key only this phone has, and shows what actually happened.
final class NotificationService: UNNotificationServiceExtension {
    private var done: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        done = contentHandler
        let c = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        content = c
        if let blob = c.userInfo["f"] as? String, let note = NoteOpener.open(blob) {
            c.title = note.title
            c.body = note.body
            c.threadIdentifier = note.agent.isEmpty ? "clocks" : note.agent
            c.categoryIdentifier = note.kind == "needs" ? "needs" : "agent"
            // Paired with more than one Mac: say which one.
            if let mac = note.mac, Keychain.notifyKeys().count > 1 { c.subtitle = mac }
            var info = c.userInfo
            info["agent"] = note.agent
            info["mac"] = note.room
            info["f"] = nil
            c.userInfo = info
        }
        contentHandler(c)
    }

    override func serviceExtensionTimeWillExpire() {
        if let done, let content { done(content) }
    }
}
