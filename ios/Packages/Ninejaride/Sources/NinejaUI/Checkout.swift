#if canImport(SwiftUI)
import SwiftUI
import WebKit
import NinejaCore

/// Paystack's payment page, shown inside the app. `onFinished` is called once when the page reaches our return address or Paystack's own "close" address
/// (see `TopUps.isCheckoutFinished`). The server asks Paystack for the real answer; nothing here decides whether the payment worked.
public struct PaystackCheckout: View {
    let url: String
    let returnUrl: String
    let onFinished: () -> Void
    let onClose: () -> Void
    public init(url: String, returnUrl: String, onFinished: @escaping () -> Void, onClose: @escaping () -> Void) { self.url = url; self.returnUrl = returnUrl; self.onFinished = onFinished; self.onClose = onClose }

    public var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Secure payment", onBack: onClose)
                CheckoutWeb(url: url, returnUrl: returnUrl, onFinished: onFinished)
            }
        }
    }
}

struct CheckoutWeb: UIViewRepresentable {
    let url: String
    let returnUrl: String
    let onFinished: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(returnUrl, onFinished) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        if let u = URL(string: url), u.scheme == "https" { v.load(URLRequest(url: u)) }
        return v
    }

    func updateUIView(_ v: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let returnUrl: String
        let onFinished: () -> Void
        private var done = false
        init(_ r: String, _ f: @escaping () -> Void) { returnUrl = r; onFinished = f }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let u = action.request.url else { decisionHandler(.cancel); return }
            if TopUps.isCheckoutFinished(u.absoluteString, returnUrl: returnUrl) {
                decisionHandler(.cancel)
                if !done { done = true; DispatchQueue.main.async { self.onFinished() } }
                return
            }
            // a payment page is only ever https; anything else (a stray app link) is refused
            decisionHandler(u.scheme == "https" || u.absoluteString == "about:blank" ? .allow : .cancel)
        }
    }
}
#endif
