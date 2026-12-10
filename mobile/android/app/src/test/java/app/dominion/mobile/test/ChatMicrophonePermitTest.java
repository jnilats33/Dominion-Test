package app.dominion.mobile.test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ChatMicrophonePermitTest {
    @Test public void permissionAloneDoesNotAllowCaptureAndArmIsSingleUse() {
        ChatMicrophonePermit permit = new ChatMicrophonePermit();
        assertFalse(permit.consume(1000, true));
        assertTrue(permit.arm(1000, true));
        assertTrue(permit.consume(1001, true));
        assertFalse(permit.consume(1002, true));
    }

    @Test public void deniedExpiredOrRevokedPermissionFailsClosed() {
        ChatMicrophonePermit permit = new ChatMicrophonePermit();
        assertFalse(permit.arm(1000, false));
        assertFalse(permit.consume(1001, true));
        permit.arm(1000, true);
        assertFalse(permit.consume(6000, true));
        permit.arm(7000, true);
        assertFalse(permit.consume(7001, false));
        assertFalse(permit.consume(7002, true));
    }

    @Test public void pauseOrCancelClearsCapturePermission() {
        ChatMicrophonePermit permit = new ChatMicrophonePermit();
        permit.arm(1000, true);
        permit.clear();
        assertFalse(permit.consume(1001, true));
    }
}
