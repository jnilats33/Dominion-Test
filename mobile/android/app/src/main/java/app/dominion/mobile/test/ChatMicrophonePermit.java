package app.dominion.mobile.test;

/** Short-lived, one-use permission for WebView audio capture after the chat action. */
final class ChatMicrophonePermit {
    private long expiresAt;

    boolean arm(long now, boolean eligible) {
        expiresAt = eligible ? now + 5000 : 0;
        return eligible;
    }

    boolean consume(long now, boolean eligible) {
        boolean armed = expiresAt > now;
        clear();
        return armed && eligible;
    }

    void clear() { expiresAt = 0; }
}
