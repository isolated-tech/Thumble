import AppKit

@MainActor final class Preview: NSObject, NSApplicationDelegate {
    var studio: WorkspaceWindow!
    func applicationDidFinishLaunching(_ notification: Notification) {
        let path = ProcessInfo.processInfo.environment["THUMBLE_WORKSPACE_QA_DIR"]!
        studio = WorkspaceWindow(directory: URL(fileURLWithPath: path))
        studio.receiverState = { ["platform": "macOS · isolated native QA", "simulated": true,
            "receiver": ["running": true, "connected": false, "ready": false, "detail": "Isolated native workspace · real profile store, no input device"],
            "settings": ["syncEnabled": false, "startAtLogin": false, "wowPaths": []], "pairing": NSNull()] }
        studio.show()
        // THUMBLE_WORKSPACE_QA_PROBE=1 prints what each companion page rendered through the
        // real WebKit bridge, then quits. Exit 1 if a page is missing.
        if ProcessInfo.processInfo.environment["THUMBLE_WORKSPACE_QA_PROBE"] == "1" { probe(pages: ["Home", "Controllers", "Design", "Games"]) }
    }
}
extension Preview {
    func probe(pages: [String], index: Int = 0) {
        DispatchQueue.main.asyncAfter(deadline: .now() + (index == 0 ? 3 : 0.8)) {
            let page = index < pages.count ? pages[index] : nil
            let script = """
            (() => { const out = { page: document.querySelector('.cside .nav[aria-current=page]')?.textContent ?? null, title: document.querySelector('.ctool h1')?.textContent ?? null,
              nav: [...document.querySelectorAll('.cside .nav')].map(n => n.textContent), cards: document.querySelectorAll('.lcard').length,
              phone: document.querySelector('.phonecard')?.textContent ?? null, errs: window.__qaErrors ?? 'none', error: document.querySelector('#toast.err')?.textContent ?? null };
              \(page.map { "[...document.querySelectorAll('.cside .nav')].find(n => n.textContent === '\($0)')?.click();" } ?? "")
              return JSON.stringify(out); })()
            """
            self.studio.probe(script) { value, error in MainActor.assumeIsolated {
                print(index == 0 ? "boot" : pages[index - 1], value as? String ?? "nil", error.map { "error: \($0)" } ?? "")
                if let text = value as? String, index > 0, !text.contains("\"page\":\"\(pages[index - 1])\"") { exit(1) }
                if page == nil { exit(0) } else { self.probe(pages: pages, index: index + 1) }
            } }
        }
    }
}
MainActor.assumeIsolated {
    let application = NSApplication.shared
    let delegate = Preview()
    application.delegate = delegate
    application.setActivationPolicy(.regular)
    application.run()
}
