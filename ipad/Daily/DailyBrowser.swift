import SwiftUI
import WebKit
import UserNotifications

struct WebDialog: Identifiable {
    let id = UUID()
    let message: String
    let cancelable: Bool
    let respond: (Bool) -> Void
    var alert: Alert {
        let title = Text("Daily")
        let detail = Text(message)
        let accept = Alert.Button.default(Text("OK")) { respond(true) }
        if cancelable {
            return Alert(title: title, message: detail, primaryButton: accept,
                         secondaryButton: .cancel { respond(false) })
        }
        return Alert(title: title, message: detail, dismissButton: accept)
    }
}

@MainActor
private final class Relay: NSObject, WKScriptMessageHandler {
    weak var owner: DailyBrowser?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.receive(message)
    }
}

@MainActor
final class DailyBrowser: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    static let home = URL(string: "https://ashrafrahyan2003-cpu.github.io/daily/")!
    private let alerts = UNUserNotificationCenter.current()
    private var alertGeneration = 0
    private var pendingDeadline: Double?
    private static let alertID = "daily.focus"
    let web: WKWebView
    @Published var dialog: WebDialog?
    @Published var loading = true
    @Published var failed = false
    @Published var signedIn = false
    @Published var selected = SectionID.today
    @Published var dark = false

    override init() {
        let config = WKWebViewConfiguration()
        let relay = Relay()
        config.websiteDataStore = .default()
        config.userContentController.add(relay, name: "dailyPad")
        let path = Bundle.main.url(forResource: "Tablet", withExtension: "js")!
        let script = try! String(contentsOf: path, encoding: .utf8)
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        relay.owner = self
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = false
        web.isOpaque = false
        load()
    }

    func load() {
        loading = true
        failed = false
        signedIn = false
        web.load(URLRequest(url: Self.home, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 30))
    }

    private static func internalPage(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == home.host && (url.port == nil || url.port == 443)
            && ["/daily", "/daily/", "/daily/index.html"].contains(url.path)
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame == false || (action.targetFrame != nil && Self.internalPage(url)) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if ["https", "http", "mailto", "tel"].contains(url.scheme ?? ""),
           action.navigationType == .linkActivated || action.targetFrame == nil {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        failed = false
    }
    private func failure(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        failed = true
        loading = false
        signedIn = false
    }
    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failure(error) }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failure(error) }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { load() }

    func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        dialog = WebDialog(message: message, cancelable: false) { _ in completionHandler() }
    }
    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        dialog = WebDialog(message: message, cancelable: true, respond: completionHandler)
    }

    func open(_ destination: String) {
        guard signedIn else { return }
        web.callAsyncJavaScript("window.dailyPadOpen(destination)", arguments: ["destination": destination],
                                in: nil, in: .page, completionHandler: nil)
    }

    func resume() {
        guard signedIn && !loading && !failed else { return }
        web.evaluateJavaScript("void window.dailyWidgetRefresh?.()", completionHandler: nil)
    }

    func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              Self.internalPage(url), let data = message.body as? [String: Any] else { return }
        switch data["type"] as? String {
        case "state":
            signedIn = data["ready"] as? Bool == true
            dark = data["dark"] as? Bool == true
            if let key = data["tab"] as? String, let tab = SectionID(rawValue: key) { selected = tab }
            if data["login"] as? Bool == true { updateAlert(nil) }
            #if targetEnvironment(simulator) && DEBUG
            if ProcessInfo.processInfo.arguments.contains("-DailySmoke"), data["login"] as? Bool == true {
                let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("LoginReady")
                try? "Daily".write(to: file, atomically: true, encoding: .utf8)
            }
            #endif
        case "timer": updateAlert(data["deadline"] as? Double)
        case "drive":
            let link = URL(string: "?tab=mem", relativeTo: Self.home)!.absoluteURL
            dialog = WebDialog(message: "Google Drive uploads use Safari. Sign in there with the same Daily account, then open Memories to add your photo.", cancelable: true) { yes in
                if yes { UIApplication.shared.open(link) }
            }
        default: break
        }
    }

    // One background reminder for the existing shared timer. Never create a second timer.
    private func updateAlert(_ deadline: Double?) {
        guard deadline != pendingDeadline || deadline == nil else { return }
        alertGeneration += 1
        let generation = alertGeneration
        pendingDeadline = deadline
        alerts.removePendingNotificationRequests(withIdentifiers: [Self.alertID])
        guard let deadline, deadline.isFinite else { return }
        let date = Date(timeIntervalSince1970: deadline / 1000)
        guard (1...604800).contains(date.timeIntervalSinceNow) else { return }
        Task {
            guard (try? await alerts.requestAuthorization(options: [.alert, .sound])) == true,
                  generation == alertGeneration, date.timeIntervalSinceNow > 0 else { return }
            let content = UNMutableNotificationContent()
            content.title = "Focus target reached"
            content.body = "Open Daily to continue or finish your session."
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)
            try? await alerts.add(UNNotificationRequest(identifier: Self.alertID, content: content, trigger: trigger))
        }
    }
}
