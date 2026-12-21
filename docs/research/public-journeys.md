# Public journey research

Only publicly visible guidance and product material informed this simulation. No private banking interfaces were accessed.

| Public source | Design decision |
| --- | --- |
| [HDFC Bank ENet beneficiary FAQ](https://www.hdfcbank.com/content/bbp/repositories/723fb80a-2dde-42a3-9793-7ae1be57c87f/?path=%2FFooter%2FResource%2FForms+Centre%2FContent%2FDetail+Page%2FForms+Center+-+Wholesale%2FENet+links%2FFAQs+on+ENET.pdf#page=14) | Separate registering a payee from making a payment. Display its activation time. |
| [ICICI Bank CMS customer kit](https://eazypay.icicibank.com/EazyPayProOnboarding/assets/pdf/Insta%20CMS%20Customer%20Kit%20A4.pdf) | Give corporate collections and support their own navigation. |
| [OnlineSBI corporate help](https://merchant.onlinesbi.sbi/sbijava/help/contactus.html) | Separate personal and business help and entry points. |
| [Axis Bank bulk uploads](https://cug.axisbank.com/corporate/cash-management-services/bulk-payment-uploads) | Let a maker prepare a batch, reuse instructions and choose future execution dates. |
| [DBS IDEAL approval guide](https://www.dbs.com/documents/1055266/33374682/ideal-getting-started-guide.pdf/6cc387db-e020-b36f-e9af-eb09577e432f#page=19) | Put pending decisions in a dedicated queue with a distinct checker identity. |
| [Bank of America security centre](https://secure.bankofamerica.com/auth/security-center/main/) | Surface session history, notifications and a fresh authentication requirement for large payments. |

## India-specific reference points

The [RBI KYC FAQ](https://www.rbi.org.in/commonman/Upload/English/FAQs/PDFs/KYC09062025.pdf) guided the separation of identity review and account opening. Strata uses a synthetic record label, fictional details and manual review. It does not perform regulated verification.

The [RBI digital payment security announcement](https://www.rbi.org.in/scripts/FS_PressRelease.aspx?prid=51155) informed access controls, risk review and transaction monitoring. The [RBI RTGS FAQ](https://www.rbi.org.in/scripts/FS_FAQs.aspx?Id=65) informed the ₹2 lakh floor.

These are design references. Rate tables, payment ceilings, timing, loan terms, risk rules and operating procedures are fictional. This exercise supplies no compliance assessment, licence or regulatory certification.
