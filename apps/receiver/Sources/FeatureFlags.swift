import Foundation

/// Features that ship in the code but stay hidden until turned on.
enum FeatureFlags {
    /// "Pair through ChatGPT": shares a temporary pairing QR through the Thumble account
    /// so ChatGPT's show_pairing_code tool can display it. Hidden by default (Dec 2026);
    /// the cloud side stays deployed. Turn on for testing with
    /// `defaults write <bundle id> chatGPTPairingEnabled -bool YES` or THUMBLE_CHATGPT_PAIRING=1.
    static var chatGPTPairing: Bool {
        ProcessInfo.processInfo.environment["THUMBLE_CHATGPT_PAIRING"] == "1" || UserDefaults.standard.bool(forKey: "chatGPTPairingEnabled")
    }
}
