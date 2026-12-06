import SwiftUI
import UIKit
import WebKit

@main
@MainActor
struct GallerySiteCheckApp: App {
    @StateObject private var check = SiteCheck()
    @AppStorage("receiver") private var receiver = ""
    @AppStorage("pairingCode") private var code = ""
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            if let webView = check.webView, check.running {
                WebScreen(webView: webView)
                    .overlay(alignment: .bottom) {
                        Text(check.status)
                            .font(.caption.monospacedDigit()).padding(9)
                            .foregroundStyle(.white).background(.black.opacity(0.8), in: Capsule())
                            .padding(.bottom, 5)
                            .allowsHitTesting(false)
                    }
            } else {
                NavigationStack {
                    Form {
                        Section("电脑接收端") {
                            TextField("http://电脑 IP:58137", text: $receiver)
                                .keyboardType(.URL)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            SecureField("配对码", text: $code).autocorrectionDisabled()
                        }
                        Section("线上实机测试") {
                            Text("首页各区块、Archive、Map 和 Balcony。测试会自动滚动、截图，结束后把报告发回电脑。请保持应用在前台。")
                            Button("开始测试") {
                                Task { await check.run(receiver: receiver, code: code) }
                            }.disabled(check.running || check.hasPending)
                            if check.hasPending {
                                Button("发送上次报告") {
                                    Task { await check.sendPending(receiver: receiver, code: code) }
                                }.disabled(check.running)
                            }
                            if !check.status.isEmpty {
                                Text(check.status).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .navigationTitle("Gallery 测速")
                }
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            if phase == .active && check.hasPending && !check.running {
                Task { await check.sendPending(receiver: receiver, code: code) }
            }
        }
    }
}

private struct WebScreen: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> UIView {
        let container = UIView()
        webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        ])
        return container
    }
    func updateUIView(_ view: UIView, context: Context) {}
}

private struct Route: Decodable {
    let path: String
    let label: String
    let steps: [Step]
}

private struct Step: Codable {
    let label: String
    let target: String
    let images: String?
    let entry: Bool?
    let ready: String?
    let scroll: String?
    let carousel: Bool?
}

private enum CheckError: LocalizedError {
    case receiver, wrongCode, response, assets, noDocument
    var errorDescription: String? {
        switch self {
        case .receiver: "请填写电脑接收页上的完整地址和配对码。"
        case .wrongCode: "配对码不正确，请核对电脑端显示的配对码。"
        case .response: "电脑接收端未确认收到报告。"
        case .assets: "测速脚本资源缺失。"
        case .noDocument: "线上页面在测量窗口内未打开。"
        }
    }
}

private final class NavigationStatus: NSObject, WKNavigationDelegate {
    var httpStatus: Int?
    var failure: String?
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failure = error.localizedDescription
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failure = error.localizedDescription
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame {
            httpStatus = (navigationResponse.response as? HTTPURLResponse)?.statusCode
        }
        decisionHandler(.allow)
    }
}

@MainActor
final class SiteCheck: ObservableObject {
    @Published private(set) var running = false
    @Published private(set) var status = ""
    @Published private(set) var webView: WKWebView?
    @Published private(set) var hasPending = false

    private let site = URL(string: "https://www.queenstown.top")!
    private let world = WKContentWorld.world(name: "GallerySiteCheck")
    private let pending = URL.applicationSupportDirectory.appending(path: "gallery-site-check-pending.json")
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        configuration.timeoutIntervalForResource = 30
        session = URLSession(configuration: configuration)
        hasPending = FileManager.default.fileExists(atPath: pending.path)
    }

    func run(receiver: String, code: String) async {
        guard !running && !hasPending else { return }
        running = true
        defer {
            webView = nil
            running = false
            UIApplication.shared.isIdleTimerDisabled = false
        }
        UIApplication.shared.isIdleTimerDisabled = true
        status = "正在连接电脑…"
        do {
            let base = try receiverURL(receiver, code: code)
            try await request(base, code: code, method: "GET", endpoint: "api/ping")
            guard let plan = Bundle.main.url(forResource: "plan", withExtension: "json"),
                  let source = Bundle.main.url(forResource: "probe", withExtension: "js") else { throw CheckError.assets }
            let routes = try JSONDecoder().decode([Route].self, from: Data(contentsOf: plan))
            let script = try String(contentsOf: source, encoding: .utf8)
            let suiteID = UUID().uuidString.lowercased()
            let started = Date().ISO8601Format()
            let store = WKWebsiteDataStore.nonPersistent()
            let config = WKWebViewConfiguration()
            config.websiteDataStore = store
            config.defaultWebpagePreferences.preferredContentMode = .mobile
            config.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world)
            )
            let browser = WKWebView(frame: .zero, configuration: config)
            browser.scrollView.contentInsetAdjustmentBehavior = .never
            browser.isUserInteractionEnabled = false
            webView = browser
            try await Task.sleep(for: .milliseconds(300))
            var pages: [[String: Any]] = []
            for route in routes {
                pages.append(await visit(route, with: browser))
            }
            let report: [String: Any] = [
                "schema": 1, "id": suiteID, "started": started, "finished": Date().ISO8601Format(),
                "site": site.absoluteString, "client": "iPhone · WKWebView",
                "device": "iOS " + UIDevice.current.systemVersion, "cache": "独立临时浏览会话，本轮内共享缓存",
                "pages": pages
            ]
            let data = try JSONSerialization.data(withJSONObject: report)
            try FileManager.default.createDirectory(at: pending.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: pending, options: .atomic)
            hasPending = true
            await deliver(base: base, code: code)
        } catch {
            status = "测试未完成：" + error.localizedDescription
        }
    }

    func sendPending(receiver: String, code: String) async {
        guard !running && hasPending else { return }
        running = true
        defer { running = false }
        do {
            await deliver(base: try receiverURL(receiver, code: code), code: code)
        } catch {
            status = error.localizedDescription
        }
    }

    private func deliver(base: URL, code: String) async {
        status = "测试完成，正在回传报告和截图…"
        do {
            try await request(base, code: code, method: "POST", endpoint: "api/report", body: Data(contentsOf: pending))
            try FileManager.default.removeItem(at: pending)
            hasPending = false
            status = "已回传到电脑。打开接收页查看各区块的耗时和截图。"
        } catch {
            status = "报告已保存在 iPhone。恢复与电脑的连接后可继续发送。\n" + error.localizedDescription
        }
    }

    private func receiverURL(_ raw: String, code: String) throws -> URL {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = components.scheme, ["http", "https"].contains(scheme),
              let host = components.host, !host.isEmpty, components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil, ["", "/"].contains(components.path),
              let url = components.url, !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CheckError.receiver
        }
        return url
    }

    private func request(_ base: URL, code: String, method: String, endpoint: String, body: Data? = nil) async throws {
        let url = endpoint.split(separator: "/").reduce(base) { $0.appendingPathComponent(String($1)) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue(code.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Gallery-Pairing")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (_, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw CheckError.response }
        if response.statusCode == 401 { throw CheckError.wrongCode }
        guard (200..<300).contains(response.statusCode) else { throw CheckError.response }
    }

    private func visit(_ route: Route, with browser: WKWebView) async -> [String: Any] {
        let navigation = NavigationStatus()
        browser.navigationDelegate = navigation
        status = route.label + " · 打开线上页面"
        let clock = ContinuousClock()
        let started = clock.now
        browser.load(URLRequest(url: URL(string: route.path, relativeTo: site)!.absoluteURL))
        var entryFrames: [[String: Any]] = []
        var launchedEntry = false
        var rows: [[String: Any]] = []
        while clock.now - started < .seconds(22) && navigation.failure == nil {
            let currentPath = try? await browser.callAsyncJavaScript(
                "return globalThis.gallerySiteCheck ? location.pathname.replace(/\\/$/, '') || '/' : null",
                arguments: [:], in: nil, contentWorld: world
            ) as? String
            if currentPath == route.path { break }
            if entryFrames.isEmpty && !launchedEntry && clock.now - started > .milliseconds(250) {
                launchedEntry = true
                // A previous route can still be painted before this route commits.
                if route.path == "/", let frame = await snapshot(browser, phase: "打开后", elapsed: ms(clock.now - started)) {
                    entryFrames.append(frame)
                }
            }
            try? await Task.sleep(for: .milliseconds(55))
        }
        for step in route.steps {
            status = route.label + " · " + step.label
            let initialFrames = step.entry == true ? entryFrames : []
            do {
                guard browser.url?.host == site.host && (browser.url?.path.isEmpty == true ? "/" : browser.url?.path) == route.path,
                      navigation.failure == nil else { throw CheckError.noDocument }
                rows.append(try await measure(step, browser: browser, startingFrames: initialFrames))
            } catch {
                var row: [String: Any] = ["label": step.label, "status": "error", "notes": [navigation.failure ?? error.localizedDescription]]
                if !initialFrames.isEmpty { row["frames"] = initialFrames }
                rows.append(row)
            }
        }
        let info = try? await browser.callAsyncJavaScript(
            "return globalThis.gallerySiteCheck?.navigation() ?? null", arguments: [:], in: nil, contentWorld: world
        )
        return ["label": route.label, "path": route.path, "httpStatus": navigation.httpStatus as Any? ?? NSNull(),
                "navigation": info as Any? ?? NSNull(), "steps": rows]
    }

    private func measure(_ step: Step, browser: WKWebView, startingFrames: [[String: Any]]) async throws -> [String: Any] {
        let arguments = try JSONSerialization.jsonObject(with: JSONEncoder().encode(step))
        _ = try await browser.callAsyncJavaScript(
            "globalThis.gallerySiteCheck.start(step); return true;",
            arguments: ["step": arguments], in: nil, contentWorld: world
        )
        var frames = startingFrames
        var early = false
        var intermediate = false
        var state: [String: Any] = [:]
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(17))
        while clock.now < deadline {
            let result = try await browser.callAsyncJavaScript(
                "return globalThis.gallerySiteCheck.state();", arguments: [:], in: nil, contentWorld: world
            )
            state = result as? [String: Any] ?? [:]
            guard !state.isEmpty else { throw CheckError.noDocument }
            let elapsed = state["elapsedMs"] as? Int ?? 0
            if !early, state["targetMs"] is NSNumber {
                early = true
                if state["status"] as? String == "running",
                   let frame = await snapshot(browser, phase: "刚进入", elapsed: elapsed) { frames.append(frame) }
            }
            if state["status"] as? String != "running" { break }
            if early && !intermediate && elapsed >= (step.entry == true ? 950 : 700) {
                intermediate = true
                if let frame = await snapshot(browser, phase: "加载中", elapsed: elapsed) { frames.append(frame) }
            }
            try await Task.sleep(for: .milliseconds(65))
        }
        if state["status"] as? String == "running" { state["status"] = "timeout" }
        let elapsed = state["elapsedMs"] as? Int ?? 0
        let finalPhase = state["status"] as? String == "complete" ? "完成" : "停止等待"
        if let frame = await snapshot(browser, phase: finalPhase, elapsed: elapsed) { frames.append(frame) }
        state["frames"] = frames
        state["label"] = step.label
        return state
    }

    private func snapshot(_ browser: WKWebView, phase: String, elapsed: Int) async -> [String: Any]? {
        guard browser.bounds.width > 0, browser.bounds.height > 0 else { return nil }
        let config = WKSnapshotConfiguration()
        config.rect = browser.bounds
        config.snapshotWidth = NSNumber(value: Double(min(browser.bounds.width, 600)))
        guard let image = try? await browser.takeSnapshot(configuration: config),
              let data = image.jpegData(compressionQuality: 0.76), !data.isEmpty else { return nil }
        return ["phase": phase, "elapsedMs": elapsed, "base64": data.base64EncodedString()]
    }

    private func ms(_ duration: Duration) -> Int {
        let parts = duration.components
        return Int(parts.seconds * 1000 + parts.attoseconds / 1_000_000_000_000_000)
    }
}
