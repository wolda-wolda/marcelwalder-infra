require ["fileinto", "mailbox"];

# Automatically route DMARC aggregate/forensic reports, SMTP TLS-RPT reports,
# and automated mailserver system notices into the dedicated DMARC folder.
if anyof (
    header :contains ["To", "Cc", "X-Original-To", "Delivered-To"] "dmarc@marcelwalder.eu",
    exists "TLS-Report-Domain",
    exists "TLS-Report-Submitter",
    header :contains "Content-Type" "report-type=tlsrpt",
    header :contains "From" [
        "noreply-dmarc-support@",
        "noreply-smtp-tls-reporting@",
        "dmarcreport@",
        "dmarc-noreply@",
        "dmarc@",
        "tlsrpt@",
        "tls-rpt@"
    ],
    header :contains "Subject" [
        "Report Domain: marcelwalder.eu",
        "Report-Domain: marcelwalder.eu",
        "DMARC Report",
        "DMARC Aggregate Report",
        "TLS-RPT",
        "SMTP TLS Report",
        "Mailserver update available!"
    ]
) {
    fileinto :create "DMARC";
    stop;
}
