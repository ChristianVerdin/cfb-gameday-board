import Combine
import UIKit
import WebKit

/// Owns the single WKWebView for the app. Tabs re-parent it; nothing reloads on tab switch.
@MainActor
final class WebContainer: NSObject, ObservableObject {
    @Published var isLoading = false
    @Published var failure: String?
    @Published private(set) var zoom = PageZoom.load()

    let webView: WKWebView
    private let refresh = UIRefreshControl()
    private var backgroundedAt: Date?
    private var observers: [NSObjectProtocol] = []
    private var pinchStart = PageZoom.actual
    private var lastApplied = PageZoom.actual
    private var lastWidth: CGFloat = 0

    override init() {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        // Lets app.js hide the Safari "Add to Home Screen" hint and know it is inside the app.
        config.userContentController.addUserScript(WebContainer.startScript(level: PageZoom.load(), width: 0))

        webView = WKWebView(frame: .zero, configuration: config)
        super.init()

        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.scrollView.bounces = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // site handles safe areas itself
        webView.backgroundColor = UIColor(red: 0.043, green: 0.071, blue: 0.125, alpha: 1)
        webView.isOpaque = false
        webView.scrollView.backgroundColor = webView.backgroundColor

        // The web view's own pinch changes the viewport scale, not the layout, and does nothing under
        // Designed for iPad on a Mac. Replace it with a pinch that drives the page zoom like a browser.
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
        pinch.delegate = self
        pinch.cancelsTouchesInView = false
        webView.addGestureRecognizer(pinch)
        applyZoom(zoom)

        refresh.tintColor = .systemYellow
        refresh.addTarget(self, action: #selector(pulled), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        // willEnterForeground, not didBecomeActive: the latter also fires after a
        // dismissed alert, a Control Centre pull and app-switcher previews, which would
        // reload the board mid-scroll during a phone call.
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: PageZoom.changed, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated {
                guard let self, let level = note.object as? Double, level != self.zoom else { return }
                self.zoom = level
                self.applyZoom(level)
            }
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification,
                                           object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.backgroundedAt = Date() }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification,
                                           object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshIfStale() }
        })
    }

    /// Runs before the page parses: marks the app and applies the saved zoom as the viewport meta appears,
    /// so loads and reloads never flash at 100%. Width 0 (not laid out yet) leaves the meta alone.
    private static func startScript(level: Double, width: CGFloat) -> WKUserScript {
        let layout = width > 0 ? Int((width / level).rounded()) : 0
        let source = """
        window.cfbNative = true;
        (function () {
          var w = \(layout), s = \(level);
          if (!w || s === 1) return;
          function fix() {
            var m = document.querySelector('meta[name=viewport]');
            if (!m) return false;
            m.content = 'width=' + w + ', initial-scale=' + s + ', minimum-scale=' + s + ', maximum-scale=' + s + ', viewport-fit=cover';
            return true;
          }
          if (fix()) return;
          var o = new MutationObserver(function () { if (fix()) o.disconnect(); });
          o.observe(document, { childList: true, subtree: true });
          document.addEventListener('DOMContentLoaded', function () { fix(); o.disconnect(); });
        })();
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    /// Reload only when the page is actually holding a stale slate.
    ///
    /// A blind reload on every foreground would wipe scroll position and the in-page
    /// filters, which is hostile on a Saturday afternoon - and usually pointless, since
    /// app.js already polls /api/live every 30s, so scores self-heal without us. So ask
    /// the page what it is holding and decide from that. No new endpoint, works offline.
    func refreshIfStale() {
        guard failure == nil else { reload(); return }      // offline screen: nothing to keep
        let away = backgroundedAt.map { Date().timeIntervalSince($0) } ?? 0
        backgroundedAt = nil
        guard away >= 15 * 60 else { return }               // the poller has it covered
        if away >= 6 * 60 * 60 { reload(); return }         // overnight in a pocket

        // Plain multi-line JS: no trailing backslashes, so nothing here depends on Swift's
        // line-continuation rules inside the payload.
        let js = """
        (function () {
          var d = window.CFB_DATA || {}, g = d.games || [];
          var live = g.some(function (x) {
            return x.gameState === "in" || x.status === "STATUS_IN_PROGRESS" || x.status === "STATUS_HALFTIME";
          });
          return JSON.stringify({ gen: d.generated_at || "", live: live });
        })()
        """
        webView.evaluateJavaScript(js) { [weak self] value, _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                guard let raw = value as? String,
                      let data = raw.data(using: .utf8),
                      let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                else { self.reload(); return }              // could not ask: assume stale
                if state["live"] as? Bool == true { return } // mid-game: leave their place alone
                let fmt = ISO8601DateFormatter()
                guard let gen = (state["gen"] as? String).flatMap({ fmt.date(from: $0) }) else {
                    self.reload(); return
                }
                // 12h means a scheduled rebuild has landed since this page loaded.
                if Date().timeIntervalSince(gen) >= 12 * 60 * 60 { self.reload() }
            }
        }
    }

    func loadIfNeeded(fragment: String = "all") {
        guard webView.url == nil else { return }
        load(fragment: fragment)
    }

    func load(fragment: String) {
        var comps = URLComponents(url: AppConfig.boardURL, resolvingAgainstBaseURL: false)!
        comps.fragment = fragment
        failure = nil
        webView.load(URLRequest(url: comps.url!, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 20))
    }

    /// Native tabs drive the site's filters through the URL hash; app.js listens for hashchange.
    /// `reapply` re-runs the hash even when it is already set (the in-page pills don't change it).
    func show(fragment: String, reapply: Bool = false) {
        guard let current = webView.url, failure == nil else { load(fragment: fragment); return }
        // Only the board page understands the hash; from any other page, load the board itself.
        guard isBoardPage(current) else { load(fragment: fragment); return }
        if webView.isLoading { load(fragment: fragment); return }   // hash set before app.js exists would be lost
        let js = reapply
            ? "if (location.hash === '#\(fragment)') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#\(fragment)';"
            : "location.hash = '#\(fragment)';"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Command-F: put the cursor in the board's search box.
    func focusSearch() {
        webView.becomeFirstResponder()
        webView.evaluateJavaScript("(function(){if(window.cfbFindGame){window.cfbFindGame();return;}var q=document.getElementById('q');if(q){window.scrollTo(0,0);q.focus();q.select();}})()",
                                   completionHandler: nil)
    }

    /// Sets the level on this window and tells the others; clamped to 50...300 percent and saved.
    func setZoom(_ level: Double) {
        let level = PageZoom.clamp(level)
        PageZoom.save(level)
        if level != zoom { zoom = level }
        applyZoom(level)
        NotificationCenter.default.post(name: PageZoom.changed, object: level)
    }

    /// Zooms the page like a browser: the viewport meta gets a narrower layout width and a matching scale,
    /// so the page reflows into the window and everything, text included, is magnified. (WKWebView.pageZoom and
    /// CSS zoom both scaled the boxes but left the text at its original size here.)
    func applyZoom(_ level: Double) {
        lastApplied = level
        let controller = webView.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WebContainer.startScript(level: level, width: webView.bounds.width))
        let width = Int((max(webView.bounds.width, 1) / level).rounded())
        let js = "(function(){var m=document.querySelector('meta[name=viewport]');if(!m){m=document.createElement('meta');m.name='viewport';document.head.appendChild(m);}m.content='width=\(width), initial-scale=\(level), minimum-scale=\(level), maximum-scale=\(level), viewport-fit=cover';})()"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    /// The window changed size: keep the layout width matched to it.
    func windowResized() {
        if webView.bounds.width != lastWidth { lastWidth = webView.bounds.width; applyZoom(lastApplied) }
    }

    func zoomIn() { setZoom(PageZoom.stepUp(from: zoom)) }
    func zoomOut() { setZoom(PageZoom.stepDown(from: zoom)) }
    func zoomReset() { setZoom(PageZoom.actual) }

    @objc private func pinched(_ g: UIPinchGestureRecognizer) {
        switch g.state {
        case .began:
            pinchStart = zoom
        case .changed:
            // Continuous while the fingers move; only the web view follows until release.
            applyZoom(PageZoom.clamp(pinchStart * g.scale))
        case .ended:
            setZoom(PageZoom.snap(pinchStart * g.scale))
        case .cancelled, .failed:
            applyZoom(zoom)
        default:
            break
        }
    }

    func reload() {
        failure = nil
        if webView.url == nil { load(fragment: "all") } else { webView.reload() }
    }

    @objc private func pulled() {
        reload()
    }

    /// The only pages that stay in the web view: the board at / or /index.html (any fragment).
    private func isBoardPage(_ url: URL?) -> Bool {
        guard isBoardHost(url), let path = url?.path else { return false }
        return path == "" || path == "/" || path == "/index.html"
    }

    private func isBoardHost(_ url: URL?) -> Bool {
        guard let host = url?.host?.lowercased() else { return false }
        return host == AppConfig.boardHost.lowercased()
    }
}

extension WebContainer: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        // Maps, ESPN gamecast, tickets, GitHub: leave the app instead of trapping the user in the web view.
        if navigationAction.navigationType == .linkActivated, !isBoardHost(url) {
            await UIApplication.shared.open(url)
            return .cancel
        }
        // Other pages on the board host (/privacy, /support, /nfl, ...) open in the system browser too.
        // Main frame only, so the board's own subresources and frames are untouched.
        if navigationAction.targetFrame?.isMainFrame ?? true, isBoardHost(url), !isBoardPage(url),
           url.scheme?.lowercased() == "https" {
            await UIApplication.shared.open(url)
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        isLoading = true
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isLoading = false
        failure = nil
        refresh.endRefreshing()
        applyZoom(zoom)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(with: error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(with: error)
    }

    private func finish(with error: Error) {
        isLoading = false
        refresh.endRefreshing()
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain, ns.code == NSURLErrorCancelled { return }
        failure = ns.code == NSURLErrorNotConnectedToInternet
            ? "You're offline. Live scores need a connection."
            : "Couldn't reach the board. \(ns.localizedDescription)"
    }
}

extension WebContainer: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ a: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith b: UIGestureRecognizer) -> Bool { true }
}

extension WebContainer: WKUIDelegate {
    // target=_blank links (none today, but ESPN markup changes): open outside.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { UIApplication.shared.open(url) }
        return nil
    }
}
