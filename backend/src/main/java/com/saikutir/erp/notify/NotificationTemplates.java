package com.saikutir.erp.notify;

/** Fixed message texts. Keep SMS texts stable: Indian DLT registration needs the exact template. */
public final class NotificationTemplates {
    private NotificationTemplates() {}

    public static String otpSms(String code, String purpose) {
        return code + " is your GrihaSetu " + purposeLabel(purpose) + " code. It is valid for 10 minutes. Do not share it with anyone.";
    }

    public static String otpEmailSubject(String purpose) { return "Your GrihaSetu " + purposeLabel(purpose) + " code"; }

    public static String otpEmailBody(String code, String purpose) {
        return """
                Your one-time %s code is:

                    %s

                It is valid for 10 minutes and can be used once. If you did not ask for it, ignore this e-mail;
                nobody can sign in without the code. GrihaSetu staff will never ask you for this code.
                """.formatted(purposeLabel(purpose), code);
    }

    public static String billSms(String society, String billNo, Object total, Object due) {
        return society + ": maintenance bill " + billNo + " of Rs." + total + " is due on " + due + ". Sign in to the society portal to view and pay.";
    }

    public static String reminderSms(String society, String unit, Object amount) {
        return society + ": dues of Rs." + amount + " for unit " + unit + " are pending. Please pay at the earliest to avoid interest.";
    }

    private static String purposeLabel(String purpose) {
        return switch (purpose) {
            case "REGISTER" -> "registration";
            case "RESET" -> "password reset";
            default -> "sign-in";
        };
    }
}
