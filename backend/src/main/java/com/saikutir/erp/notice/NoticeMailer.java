package com.saikutir.erp.notice;

import com.saikutir.erp.notify.NotificationService;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * Queues a published notice for every recipient through the shared notification outbox. It is called inside
 * the publishing transaction, so a rolled-back publish never sends anything; delivery and retries happen in the
 * background (see Settings → Notifications → Delivery log).
 */
@Service
public class NoticeMailer {

    private final NotificationService notify;

    public NoticeMailer(NotificationService notify) { this.notify = notify; }

    public boolean configured() { return notify.emailReady(); }

    public int queue(long noticeId, String societyName, String title, String body, List<String> recipients) {
        for (String to : recipients)
            notify.email(to, "[" + societyName + "] " + title,
                    body + "\n\n— " + societyName + "\nThis notice is also on the society app.", "NOTICE", "notice", noticeId);
        return recipients.size();
    }
}
