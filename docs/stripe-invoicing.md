# Manual Stripe invoices

The customer submits the existing website order form. n8n sends the existing
Telegram notification. Review the order, create and email an invoice in the
Stripe Dashboard, then set up the server after confirming payment in Stripe.

The website and n8n remain notification-only. No Stripe API credential, imported
workflow, checkout integration or server configuration change is needed.

## One-time setup

1. Complete Stripe account activation before accepting live payments. Check
   your business details, invoice branding and available payment methods.
2. Use a Stripe sandbox to practice creating an invoice before invoicing a
   real customer. Use your own email for a test invoice.
3. You can add a one-time invoice item when creating an invoice; products
   do not need to exist beforehand.

## When an order arrives in Telegram

1. Review the requested game, player slots, setup notes and availability.
   Use the customer and billing details from the order notification. Keep
   the order reference so you can match the invoice to the request.
2. Open [Stripe Invoices](https://dashboard.stripe.com/invoices) and choose
   **Create invoice**. For real orders, check you are in the intended live
   account; use a sandbox only for test orders.
3. Select the customer or choose **Add new customer**. Enter their name,
   email, company if applicable, and billing address.
4. Set the customer's **Language / Språk** to **English** for Intuitive Gaming.
5. Choose **Add one-time item**. Use an English description such as
   `Call of Duty 2 server hosting - one month` and select **EUR**.
6. Set the unit price to **EUR 0.30** and quantity to the number of slots.
   For example, **32 slots x EUR 0.30 = EUR 9.60** for one month. Confirm
   the final amount, service dates, any applicable tax, and payment due date.
7. Add the order reference to the invoice memo so it can be matched to Telegram.
8. Select **Email invoice with link**, review the invoice, and send it.
   Stripe emails the customer an invoice with a hosted payment page.
9. Check that the invoice shows **Paid** in Stripe before setting up the server.

These are standalone invoices. Create the next month's invoice manually when
renewal is due; this flow does not enroll the customer in automatic billing.

## English and Swedish

Stripe uses the customer's preferred language for invoice emails and PDFs,
as well as receipt emails and PDFs. Choose English for Intuitive Gaming
customers and keep custom invoice descriptions and memos in English.

The language preference belongs to the Stripe customer record. Customers
from the other website can keep Swedish. If the same customer buys from both
websites, check which customer record and language you select before sending;
editing a shared record's preference affects future documents for that record.
Your own Dashboard interface can be used in either language.

## References

- [Create and send invoices in the Stripe Dashboard](https://docs.stripe.com/invoicing/dashboard)
- [Customer preferred languages](https://docs.stripe.com/invoicing/customize#customer-preferred-languages)
