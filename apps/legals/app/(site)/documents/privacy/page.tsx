import Link from "next/link";
import { ContactEmail, EntityTable, LegalPage, Section } from "@/components/legal";
import { pageMetadata } from "@/components/seo";

const seo = { title: "Privacy notice", description: "How BitoCard handles personal information and your privacy rights under GDPR, US state laws, PIPEDA, NDPA, POPIA and Asian privacy laws.", path: "/documents/privacy" };

export const metadata = pageMetadata(seo);

export default function PrivacyNotice() {
  return (
    <LegalPage
      seo={seo}
      intro={<>
        <p>This notice explains how BitoCard handles personal information when you visit our websites, create a customer account on our store at bitocard.com, buy from it, sell with BitoCard as a reseller, or contact us.</p>
        <p>We will update this notice before we launch any other service that collects more.</p>
      </>}
    >
      <Section id="who" title="1. Who we are">
        <p>BitoCard is operated by companies in the Golojan group. The company responsible for your personal information depends on where you are. Depending on local law, it is your “controller”, “business”, “organisation”, “responsible party” or “data fiduciary”.</p>
        <EntityTable caption="Responsible entity by region" />
        <p>If your region is not listed, Golojan Technologies LLC is responsible. You can reach any of these companies at <ContactEmail />.</p>
      </Section>

      <Section id="scope" title="2. What this notice covers">
        <p>This notice covers bitocard.com and its subdomains, including our main site (bitocard.com), this legal site and our documentation, reseller, administration and API sites, and any email you send us. It does not cover third-party websites we link to.</p>
      </Section>

      <Section id="collect" title="3. What we collect">
        <h3>When you visit our websites</h3>
        <p>Like any website, our servers receive technical information so they can deliver pages and protect the service. This includes your IP address, browser and device type, the pages you request, the referring page, and the date and time of your visit. Our hosting provider processes this information in server and security logs.</p>
        <h3 id="abuse-protection">Protecting accounts from bots and abuse</h3>
        <p>Before you sign in or create an account, we may ask you to slide a puzzle piece into place, to show you are a person. We record each puzzle and how it went (whether it was solved, how long the drag took, failed tries), your IP address and browser, and the email address or mobile number you then sign in or up with, for up to 90 days, to stop automated sign-ins and spot abuse. The puzzle uses no cookies and no outside service.</p>
        <p>We do not accept addresses from temporary or throwaway email providers. An account using one may be signed out and closed after we tell you, keeping only the order and payment records the law asks us to keep. To stop one person using many accounts, we record which accounts send airtime, data or mobile money to each mobile number, refuse a number used from too many accounts or blocked for abuse, and allow Spin and win once per confirmed mobile number.</p>
        <p>Our systems also look for accounts that may be fake or misused: for example names that look made up, many accounts topping up the same number, repeated failed checks, chargebacks or rejected deposits. They give each such account a score, and our internal assistant (an AI model run for us by Anthropic or OpenAI, which may not use it to train its models) reads the account&apos;s name, email address, country, when it joined, a summary of its orders and those signals to explain the score. An account whose score is high enough is blocked straight away (you cannot sign in, the email address cannot sign up again and its mobile numbers cannot be topped up), and we email the account&apos;s address. Our staff then review every blocked account and either unblock it or delete it 24 hours after telling you; we email you either way. A blocked address is kept only as a one-way fingerprint so it cannot sign up again. If you think we got it wrong, contact us and a person will look again. The scores and reasons are kept while the account is open and for the record of any decision.</p>
        <h3>When you choose your country on our store</h3>
        <p>If you tell our store which country you shop from (or that you want to see everything), we remember that choice in a cookie on your device so the store can show products for your country. We use it only for that, keep no record of it against you, and you can change or delete it at any time. See our <Link href="/documents/cookies">cookie notice</Link>.</p>
        <h3>When you create an account on our store</h3>
        <p>Your name, your email address, and your password, which we store only as a one-way hash we cannot reverse. We also keep when you signed in, failed sign-in attempts (to protect your account), and the codes we email to confirm your address or reset your password, stored only as hashes. A cookie keeps you signed in; see our <Link href="/documents/cookies">cookie notice</Link>.</p>
        <p>You can keep up to five confirmed mobile numbers on your account; we keep each one with when it was confirmed and which is your default, until you remove it or close your account. If you sell or buy airtime on our airtime exchange, we keep each trade: the network, amount, rate, what we paid or charged, the confirmed mobile number it was sent from (selling) or the confirmed number you asked us to top up (buying), when it was sent, received or refunded, and which of our lines handled it. Our staff use it to match transfers to sellers, send airtime to buyers, and look into transfers a network reverses or reports as fraud. We keep it with your wallet&apos;s records. The pool we show everyone contains only totals per network, never anyone&apos;s trades or numbers.</p>
        <p>If you add money to your wallet by bank deposit, we keep each request: the amount, the reference we gave you, our account you paid into, whether you paid cash or by transfer, the name you told us the money came from and anything you added, and what our staff found and credited (with the bank&apos;s reference). Our finance staff use it to match the money in our bank to you. We keep it with your wallet&apos;s records.</p>
        <p>If you withdraw wallet money through Tremendous, we keep the email address it goes to (the one you sign in with, kept encrypted), the name it is addressed to (as your identity check verified it), each withdrawal&apos;s amount, currency, reference and outcome, and pass Tremendous your name, that email address and the amount so it can send you the reward. These are kept with your wallet&apos;s records.</p>
        <p>If you use the free public spins before signing in, we keep its server-set spin outcomes, total, market, expiry and claim status against a random claim token for up to 30 days. The cookie contains only that token. If you claim it, we link the claim to your customer account and keep the wallet ledger record for audit and fraud prevention.</p>
        <h3 id="promotions">When you take part in our promotions or invite friends</h3>
        <p>On bitocard.com and BitoCard&apos;s app, we keep where you created your account (the website or the app), the bonuses we added to your wallet (welcome, top-up and referral), and a one-way fingerprint of the email address each welcome or referral bonus was for, so each is given only once. If you invite people, we keep your referral code, who signed up with it, whether they confirmed their email, and how many times your link was opened each day on the website and in the app: those are counts only, nothing about the people who opened it. The people you invited appear to you only by their first name and the initial of their last name, with when they joined. If you sign up with someone&apos;s link, they see that you joined, by your first name and initial, and whether their bonus was paid; never your email address or anything else about you. A link you open keeps its code in a cookie for 30 days so sign-up can fill it in; see our <Link href="/documents/cookies">cookie notice</Link>. If you open someone&apos;s link on an Android phone and choose to get the app, we send you to Google Play with their referral code attached, and Google Play passes that code (and its own note of where the install came from) to BitoCard&apos;s app when it first opens. The app reads it once, keeps only the referral code on your phone until you sign up, then removes it; Google Play handles the install under Google&apos;s own privacy policy.</p>
        <h3>When you buy from our store</h3>
        <p>What you bought, its value and price, when, and the details needed to deliver it: for example the mobile number to top up, the smartcard or meter number to pay (and the account name the provider returns for you to confirm), or the email address to send codes to. We keep the codes, PINs and licence keys you buy encrypted, and show them only to you.</p>
        <p>Each order has its own page, linked from its emails. It shows the order only to you: signed in to the account that bought it, or after you enter a code we email to the order&apos;s address (kept only as a hash, valid for 10 minutes). We record when its codes were first shown there and how often, so the store can help if a code is disputed, and we email you when they are shown (at most once a day) so you notice if it was not you.</p>
        <p>If you buy a virtual phone number, we keep the SMS it receives and sends (the other party&apos;s number, the text, kept encrypted, and when) for 90 days, so you can read them on your order&apos;s page, and so can the store that sold it to you. They are deleted with the number if it is not renewed. We email you before your number expires, when it is paused, and before it is deleted.</p>
        <p>You pay on the payment provider&apos;s secure page. We never receive or store your full card number, card security code or mobile money PIN. The provider tells us the payment&apos;s amount, status, reference and the method you used, which we keep with your order and use for refunds.</p>
        <h3>When you buy VPN access</h3>
        <p>We do not sell VPN access in any country yet. Where we do, we keep the VPN username we make for your order and its password (encrypted, shown only to you on your order&apos;s page), when your access started and ends, its status (for example active, ended or suspended), when you revealed your sign-in details and when you changed your password.</p>
        <p>We do not send the VPN network provider that runs the service your name, email address, phone number or payment details: it receives only the username and password we make and the dates your access starts and ends. When you connect, the provider necessarily handles your device&apos;s IP address and the traffic you send through it. We do not see which websites you visit or what you do while connected. Before we sell VPN access, we will set out here what connection information the provider keeps, and for how long. If the provider reports abuse of your access, we may receive the details of its report and match them to your order.</p>
        <h3 id="app">When you use BitoCard&apos;s app</h3>
        <p>BitoCard&apos;s app for iPhone and Android uses the same account as bitocard.com, and what you do in it is kept as described in this notice. In addition:</p>
        <ul>
          <li><strong>On your phone</strong> the app keeps your sign-in in the phone&apos;s secure storage (the iPhone keychain, or Android&apos;s encrypted storage) and your choice of light or dark appearance. Signing out removes the sign-in.</li>
          <li><strong>Face ID, fingerprint or your phone&apos;s PIN</strong> confirm payments and show your codes. Your phone checks them itself: the app only learns whether the check passed, and we never receive your face, fingerprint or PIN.</li>
          <li><strong>Notifications.</strong> If you allow notifications, we keep your phone&apos;s notification token (encrypted), whether it is an iPhone or Android, the app&apos;s version and when it was last used, and send your notices through Apple&apos;s push service (iPhones) or Google&apos;s Firebase Cloud Messaging (Android). Each notice carries its title, a short message and the screen it opens, never codes or card details. You can turn notifications off in the app&apos;s Settings or your phone&apos;s settings.</li>
          <li><strong>The camera and your photos</strong> are used only when you choose to photograph a gift card you are selling; those photos are handled as described for gift card sales.</li>
          <li><strong>Your contacts.</strong> Only when you choose a number from your contacts to top up, and only if you allow it, the app reads your contacts&apos; names and phone numbers on your phone. To mark which of them are already on BitoCard, it sends us a one-way fingerprint (a SHA-256 hash) of each of your country&apos;s numbers, never the numbers or names, and we answer with the fingerprints that match a BitoCard account&apos;s confirmed mobile number. We do not keep the fingerprints you send or which of your contacts matched: only how many numbers you checked that day, for two days, so no one can use it to look up numbers in bulk. Being on BitoCard is all a match shows: never anyone&apos;s name, account or anything else. The same works the other way: once you confirm a mobile number on bitocard.com or in the app, people who have that number in their contacts can see in the app that it is on BitoCard. You can turn contacts access off in your phone&apos;s settings, and type numbers instead.</li>
          <li><strong>The app&apos;s version</strong> and whether it runs on iPhone or Android are sent with each request, so we can tell you when an update is needed.</li>
          <li><strong>Deleting your account</strong> can be done in the app (Settings, then Delete your account), as well as by asking us; see section 7.</li>
        </ul>
        <h3>When you report a problem with an order</h3>
        <p>If you report a problem with an order (a dispute), we keep what you tell us: the subject, your messages and replies, which order and payment it is about, and when. We also keep the replies and notes of the store you bought from and of BitoCard, how the dispute was handled, and its outcome, such as a refund. The store that sold you the order sees your dispute and answers it first; BitoCard sees it too, and decides it if the store passes it on or if you bought from BitoCard&apos;s own store. Some notes are written only for the store and BitoCard and are not shown to you; you can ask for them as part of a request for your information (see section 10).</p>
        <p>If you dispute a card payment with your bank (a chargeback), the payment provider tells us the amount, its reason code and the outcome, and we keep these with your order and share them with the store that sold it.</p>
        <h3>When an identity check is needed</h3>
        <p>For some products in some countries, the law or our fraud controls require you to verify your identity once. Resellers verify themselves, and their business, before they can sell.</p>
        <p><strong>In African countries we check identities ourselves, with BitoCard Verify</strong> (verify.bitocard.com). You give your name, date of birth, the type and number of your ID document, photos of the document, a selfie and a few short photos taken while you follow on-screen instructions (to show they are taken live). A business that is registered also gives its registered name, number and address, its registration certificate, a proof of address and a document listing its directors or owners. Your photos and selfie are biometric data: we ask for your explicit consent first. We remove location and device details from photos before storing them; documents are encrypted and kept in private storage in the United States, and your ID number is encrypted. A person reviews every check: our staff, or, where you are a customer of a store run by a registered business whose own checks we have verified, that store&apos;s staff, who can then see your documents to decide. We keep the documents of a declined check for 90 days, and of an approved check for up to five years after it, for our legal record keeping, then delete them.</p>
        <p>Elsewhere, Didit checks an identity document and compares it with a selfie, which involves biometric data, and we ask for your explicit consent first; from Didit we keep only the outcome, your verified name and the document&apos;s country, never images or document numbers. In Nigeria, opening a bank account number for your wallet may need your BVN, which we pass to Flutterwave after you approve it and do not keep (a reseller owner&apos;s is kept encrypted only until their accounts are opened).</p>
        <h3>When you visit a store run by a reseller</h3>
        <p>When you open a page of a reseller&apos;s store hosted by BitoCard (on its bitocard.com address or its own domain), our server counts the page view for that store, so the reseller can see how many people visit it. We count without cookies and keep nothing about you: only, per store, address and day, how many pages were viewed and how many visitors there were. To count each visitor once a day, we keep a one-way code made from your IP address, your browser&apos;s description and the store&apos;s address, mixed with a random value that changes every day. At the end of the day the code and that day&apos;s random value are deleted, so visits can never be linked to you or to each other across days. Crawlers, link previews and pages loaded in advance are not counted. BitoCard&apos;s own store is not counted this way.</p>
        <h3>When you sell with BitoCard as a reseller</h3>
        <p>If you open a reseller account on Seller Head Quarters (shq.bitocard.com), or join a reseller&apos;s team, we keep:</p>
        <ul>
          <li>your name, email addresses, mobile numbers (the sign-in numbers you confirm with a code, and the number the owner gives when opening the reseller account, which is not confirmed and which our team uses only to reach you about your account) and your password, stored only as a one-way hash; your team role; when you signed in, the devices you signed in on and those you turned notifications on for;</li>
          <li>if you use two-step sign-in (your choice, or required by your reseller account): how you receive the second step (an authenticator app, a code emailed to your primary address or one texted to your confirmed mobile number), your authenticator app&apos;s secret key (kept encrypted), your recovery codes and the codes we send you (each stored only as a hash), when you set it up, and when BitoCard support reset it and why;</li>
          <li>your business: its name, country and, after its business check, its type, registered name, number and address (see &ldquo;When an identity check is needed&rdquo;);</li>
          <li>your wallet, top-ups, orders, fees, invoices, what you owe and your credit limit, payouts and the accounts you add for payouts: bank accounts (the account number kept encrypted; we check the account name with the bank through Flutterwave before paying out) mobile money wallets on your own confirmed phone number (kept encrypted), which we pass to pawaPay to find the wallet&apos;s network and to send the payout; and Tremendous payouts to your own confirmed email address (kept encrypted), where we pass Tremendous your name and that address to send the payout as a reward;</li>
          <li>your stores: their names, addresses, designs, pages and the logos and images you upload, with who uploaded each file and when. Uploaded files are stored with DigitalOcean in the United States and are public once you publish them on a store, so do not upload pictures of people or anyone&apos;s personal details;</li>
          <li>your domains, where we switch them on: if you buy a domain through BitoCard, the registrant contact details you give (name, organisation, email, phone and postal address), which we pass to our registrar, Vercel Inc., to register it in your name; registries may publish some of them in their public directories under their own rules. If you set your domain up to send your store&apos;s emails, those emails are sent through Resend from your domain;</li>
          <li>if you connect your own supplier or payment gateway accounts, their credentials, kept encrypted and used only for your own orders and payments, and the orders and payments made through them, which we process on your behalf;</li>
          <li>your API keys (only a hash and their last characters) and your webhook endpoints and their delivery logs.</li>
        </ul>
        <h3>When you chat with a store or ask for help</h3>
        <p>Your chats and questions (support tickets) with a store or with BitoCard: what you and those answering write, when, who answered (the store, BitoCard or an AI assistant), the order it is about if you choose one, and notes the store and BitoCard write for each other, which you do not see. The store you bought from sees your chats and questions with it; BitoCard sees them too and answers those passed to it.</p>
        <p><strong>Chatting without an account.</strong> If you chat with a store without signing in, we ask your name and email address so the store can answer you and email you when it replies while you are away. We do not check the email address. A cookie (<code>bc_chat</code>) keeps the chat on your browser for 30 days.</p>
        <p><strong>Photos and files.</strong> Photos (JPEG, PNG) and PDFs you or the store send in a chat are kept with the chat, encrypted, in private storage in the United States, seen only by you, the store and BitoCard, and deleted with the chat. We remove the hidden details phones add to photos (such as where they were taken). They are never sent to an AI assistant.</p>
        <p><strong>AI assistants.</strong> Where a store (or BitoCard) has switched on an AI assistant, your messages are sent to the AI provider it chose, Anthropic, OpenAI or DeepSeek, to write the answer, with the store&apos;s own information about its business and, so it can answer you personally, your name, email address, confirmed mobile number, country and currency from your account (as a visitor, the name and email you gave). Before anything is sent, card and account numbers, codes, PINs and passwords are hidden. The assistant can look up only what the store sells and your own orders at that store (what, when and their status, never codes). DeepSeek processes data in China. A store that uses its own account with one of these providers chooses that provider for its customers. We tell you in the chat that you are talking to an AI assistant, and you can ask for a person at any time.</p>
        <p><strong>Engineering.</strong> If your question shows a problem in our systems, we may describe it to our engineers on GitHub, with no names, email addresses, phone numbers, codes or account numbers.</p>
        <h3>When you contact us</h3>
        <p>If you email us, we receive your email address, your name if you include it, and the content of your message.</p>
        <h3>What we do not collect</h3>
        <p>We do not collect your full card details or precise location, and we do not use analytics, advertising or tracking cookies, or any tracker that follows you across sites or days. See our <Link href="/documents/cookies">cookie notice</Link>.</p>
        <p>Apart from biometric data in identity checks, with your explicit consent, we do not collect sensitive personal information, and we do not make decisions about you based solely on automated processing, including profiling. If an identity check fails, you can ask for it to be reviewed by a person.</p>
      </Section>

      <Section id="use" title="4. How we use it and our legal bases">
        <div className="legal-table">
          <table>
            <caption>Purposes and legal bases</caption>
            <thead><tr><th scope="col">Purpose</th><th scope="col">Information</th><th scope="col">Legal basis (where required)</th></tr></thead>
            <tbody>
              <tr><th scope="row">Deliver the website, keep it secure, and prevent abuse and fraud</th><td>Technical information</td><td>Our legitimate interests in running a secure website</td></tr>
              <tr><th scope="row">Provide your account, take your payment, deliver your order, send its codes and receipts, and refund you if we cannot deliver</th><td>Account, order and payment information</td><td>Performance of our contract with you</td></tr>
              <tr><th scope="row">Provide VPN access: set it up, end it when its term ends or it is refunded, change its password, and suspend it for abuse</th><td>Order information; your VPN username, password, status and dates; abuse reports from the VPN network provider</td><td>Performance of our contract with you; our legitimate interests in preventing abuse of the service; legal obligation where we must report it</td></tr>
              <tr><th scope="row">Handle problems you report with an order, decide them, and refund you or put things right</th><td>Account, order and payment information; your dispute and its messages</td><td>Performance of our contract with you, and our legitimate interests in resolving complaints fairly</td></tr>
              <tr><th scope="row">Respond to card payment disputes (chargebacks) and protect against fraud</th><td>Order and payment information; the dispute&apos;s details from the payment provider</td><td>Our legitimate interests in defending payments and preventing fraud</td></tr>
              <tr><th scope="row">Check your identity where the law or fraud controls require it, and prevent fraud</th><td>Account and order information, identity check results; biometric data during a document check</td><td>Legal obligation, or our legitimate interests in preventing fraud; explicit consent for biometric data</td></tr>
              <tr><th scope="row">Provide reseller accounts, stores, domains and payouts, and check resellers and their businesses</th><td>Reseller account, business, wallet, payout, store, domain and integration information; identity and business check results</td><td>Performance of our contract with the reseller; legal obligation, or our legitimate interests in preventing fraud, for the checks</td></tr>
              <tr><th scope="row">Show resellers how many people visit their stores</th><td>Technical information, reduced to daily counts the same day</td><td>Our legitimate interests, and the reseller&apos;s, in knowing how their store is used, in a way that keeps nothing about you</td></tr>
              <tr><th scope="row">Run our promotions: pay welcome, top-up and referral bonuses once each, show you how your invitations are doing, and stop abuse</th><td>Account information, where you signed up, your referral code and who signed up with it, daily counts of your link being opened, bonuses paid, email fingerprints</td><td>Performance of our contract with you (the promotion&apos;s rules), and our legitimate interests in preventing abuse of our promotions</td></tr>
              <tr><th scope="row">Keep accounting and tax records</th><td>Order and payment information</td><td>Legal obligation</td></tr>
              <tr><th scope="row">Answer your chats and questions, with people and, where a store or BitoCard has switched one on, an AI assistant</th><td>Your messages and those answering them; your account and, if you choose one, an order</td><td>Performance of our contract with you, and our legitimate interests (and the store&apos;s) in helping customers quickly</td></tr>
              <tr><th scope="row">Reply to your enquiries</th><td>Contact details and message</td><td>Our legitimate interests in responding to you, or steps you ask us to take before entering into a contract</td></tr>
              <tr><th scope="row">Meet legal obligations, and establish or defend legal claims</th><td>Any of the above, where relevant</td><td>Legal obligation, or our legitimate interests</td></tr>
            </tbody>
          </table>
        </div>
        <p>Where the law requires consent, such as for non-essential cookies in some countries, we will ask for it first, and you can withdraw it at any time.</p>
      </Section>

      <Section id="share" title="5. Who we share it with">
        <ul>
          <li><strong>Service providers</strong> who act on our instructions. Vercel Inc. hosts our websites and delivers them through its global network, and our database host stores our records in the United States. Resend and MailerSend send our emails, including your codes and receipts. Our email provider handles messages you send us.</li>
          <li><strong>Our domain registrar</strong>, Vercel Inc., which receives the registrant contact details of domains resellers buy through BitoCard, and the registries of those domain endings. <strong>DigitalOcean</strong> stores the logos and images uploaded to stores and our sites, in the United States.</li>
          <li><strong>Payment providers</strong> that take your payment and send refunds: Stripe (cards), Flutterwave (cards, bank transfer and mobile money), Monnify (Nigerian bank transfer and cards), Paystack (cards, bank transfer, USSD and mobile money in Nigeria, Ghana, Kenya and South Africa), PayPal (your PayPal balance or a card, on PayPal&apos;s own page; where PayPal does not take your currency you are charged in US dollars at the rate shown first) and pawaPay (mobile money), depending on your country and the method you choose. pawaPay also sends resellers&apos; withdrawals to their mobile money wallets, and Tremendous (in the United States) sends withdrawals resellers and customers choose to take as a Tremendous reward, receiving the recipient&apos;s name (as verified), email address and the amount. Each also processes your payment under its own privacy notice.</li>
          <li><strong>Identity check providers</strong>, where a check is needed: Didit (document and selfie checks outside Africa) and Flutterwave (BVN checks for Nigerian bank account numbers). In Africa we check identities ourselves (BitoCard Verify), storing documents with DigitalOcean in the United States.</li>
          <li><strong>The store you buy from</strong>, when it is a registered business whose own checks we have verified: its staff review your identity check and see your documents, only to verify you.</li>
          <li><strong>The store you bought from</strong>, if it is a reseller&apos;s store: it sees your account details, your orders and your disputes with it, so it can serve you and answer your problems. Each store also has its own privacy notice for what it does with your information.</li>
          <li><strong>The companies that fulfil your order</strong>, such as the mobile network, pay-TV operator or utility, which receive only what they need to deliver it (for example the number to top up). <strong>The VPN network provider</strong> that runs VPN access receives only a username and password we make for your order, never your name or contact details (see section 3).</li>
          <li><strong>AI providers</strong>, Anthropic, OpenAI and DeepSeek (which processes data in China), where a store or BitoCard has switched on an AI assistant: they receive your chat and question messages, with card and account numbers, codes, PINs and passwords hidden, your name, email address, confirmed mobile number, country and currency, and the store&apos;s information about its business, to write answers.</li>
          <li><strong>Apple and Google</strong>, if you allow notifications in BitoCard&apos;s app: Apple&apos;s push service (iPhones) and Google&apos;s Firebase Cloud Messaging (Android) receive your phone&apos;s notification token and each notice&apos;s title, message and the screen it opens, to deliver it.</li>
          <li><strong>Golojan group companies</strong> listed above, where needed to run BitoCard or answer you.</li>
          <li><strong>Authorities, courts and advisers</strong>, where the law requires it or to protect our rights, users or the public.</li>
          <li><strong>A buyer or successor</strong>, if all or part of our business is reorganised or sold, subject to this notice.</li>
        </ul>
        <p>We do not sell personal information. We do not share it for cross-context behavioural advertising or use it for targeted advertising.</p>
      </Section>

      <Section id="transfers" title="6. International transfers">
        <p>Our group companies are in the United States, the United Kingdom and Nigeria, and our websites are hosted mainly in the United States through a global network. Your information may therefore be processed outside your country.</p>
        <p>When we transfer personal information, we use the safeguards your local law requires. These include adequacy decisions, the European Commission’s Standard Contractual Clauses, the UK International Data Transfer Addendum, and contractual commitments that meet the Nigerian, South African, Canadian and Asian laws described below. Contact us for more information about these safeguards.</p>
      </Section>

      <Section id="retention" title="7. How long we keep it">
        <ul>
          <li>Server and security logs are kept by our hosting provider for a short period, usually no longer than 30 days.</li>
          <li>The daily code used to count a store&apos;s visitors is deleted at the end of the day. The daily counts, which contain no personal information, are kept for about 13 months.</li>
          <li>Uploaded images are kept while they are used on a store or our sites; uploads never completed are deleted within a day. A domain&apos;s registrant details are kept while it is registered through us, and as long as our records of its purchase.</li>
          <li>Your account is kept while it is open. Delete it yourself in BitoCard&apos;s app, or ask us to close it, at any time. Deleting it in the app removes your name, email address, mobile numbers and password at once, signs you out everywhere and forgets your phones; asking us, we delete your account details within 30 days. Either way we keep what we must for the records below. While your wallet still holds money, or an order, sale, trade, deposit or payout is still open, it cannot be deleted until that is settled.</li>
          <li>A phone&apos;s notification token is kept until you sign out of the app, turn notifications off, or the push service tells us it is no longer valid.</li>
          <li>Orders, payments and refunds are kept for as long as accounting and tax laws require, usually six years after the order.</li>
          <li>VPN usernames, passwords, statuses and dates are kept with the order they belong to, like orders.</li>
          <li>Disputes and their messages are kept with the order they are about, for as long as we keep the order (usually six years after it), so we can deal with any claim about it.</li>
          <li>Bonuses paid, and the email fingerprints that make each one once only, are kept with your wallet&apos;s records. Your referral code and who signed up with it are kept while your account is open; the daily counts of your link being opened, which say nothing about who opened it, are kept while your account is open.</li>
          <li>Bank accounts you add for payouts are kept until you remove them, and then only with the records of the payouts that used them.</li>
          <li>Identity check outcomes are kept while your account is open and for up to five years after, where anti-fraud or anti-money-laundering rules require it.</li>
          <li>Chats are deleted 12 months after they end, with their photos and files (and the name and email a visitor gave, once they have no chat left and have not been back for 12 months); support questions two years after they are resolved, with their messages.</li>
          <li>Correspondence is kept for as long as we need it to deal with your enquiry, then for up to two years, unless a longer period is needed to meet a legal obligation or to establish or defend a legal claim.</li>
        </ul>
      </Section>

      <Section id="security" title="8. Security">
        <p>We use encrypted connections (HTTPS), security headers and access controls, and we choose providers with strong security practices. Bank account numbers are encrypted. No method of transmission or storage is completely secure, but we work to protect your information and will notify you and regulators of a breach where the law requires it.</p>
      </Section>

      <Section id="children" title="9. Children">
        <p>Our websites are for adults and are not directed to children. We do not knowingly collect personal information from anyone under 18. If you believe a child has sent us personal information, contact us and we will delete it.</p>
      </Section>

      <Section id="rights" title="10. Your rights">
        <p>Depending on where you live, you may have the right to:</p>
        <ul>
          <li>know what personal information we hold about you and get a copy;</li>
          <li>correct inaccurate information;</li>
          <li>have your information deleted;</li>
          <li>restrict or object to our use of it;</li>
          <li>receive it in a portable format;</li>
          <li>withdraw consent where we rely on it;</li>
          <li>appeal our decision on your request; and</li>
          <li>complain to a data protection regulator.</li>
        </ul>
        <p>Some rights are limited by law: we must keep some records, such as those of your orders and payouts, for as long as anti-money-laundering, accounting and tax laws require.</p>
        <p>To use these rights, email <ContactEmail />. We may need to verify your identity first. We will not charge a fee or treat you differently for using your rights, and we will reply within the time your local law requires. You can also ask an authorised agent to make a request for you; we may ask for proof that they are authorised.</p>
      </Section>

      <Section id="regions" title="11. Information for your region">
        <h3 id="europe">United Kingdom, European Economic Area and Switzerland</h3>
        <p>Golojan Ltd (company no. 17481904, 12 Devon Road, Canterbury CT1 1RP) is the controller under the UK GDPR, the EU General Data Protection Regulation and the Swiss Federal Act on Data Protection. Our legal bases are set out in section 4. You may complain to the UK Information Commissioner’s Office, the data protection authority in the EEA country where you live or work, or the Swiss Federal Data Protection and Information Commissioner. We would appreciate the chance to address your concern first.</p>

        <h3 id="united-states">United States</h3>
        <p>This section applies to residents of California and of other states with comprehensive privacy laws, including Colorado, Connecticut, Texas, Utah and Virginia. In the last 12 months we have collected identifiers (such as IP address and email address) and internet activity on our websites (such as pages visited). We collect them from you and your device, for the purposes in section 4, and keep them as set out in section 7. We disclose them only to the service providers and recipients in section 5.</p>
        <p>We do not sell or share personal information, use it for targeted advertising or profiling, or collect sensitive personal information. We honour Global Privacy Control signals. You have the rights in section 10, including to know, correct and delete. If we decline your request, you can appeal by replying to our decision. If your appeal is denied, you may contact your state Attorney General.</p>

        <h3 id="canada">Canada</h3>
        <p>We handle personal information in line with the Personal Information Protection and Electronic Documents Act (PIPEDA), Quebec’s Act respecting the protection of personal information in the private sector, and similar provincial laws. You can reach the person responsible for privacy at <ContactEmail />. You may complain to the Office of the Privacy Commissioner of Canada or, in Quebec, the Commission d’accès à l’information.</p>

        <h3 id="africa">Africa</h3>
        <p>De-Golojan Technologies Ltd is responsible for personal information of people in Africa. We handle it in line with the Nigeria Data Protection Act 2023, South Africa’s Protection of Personal Information Act 2013 (POPIA), Kenya’s Data Protection Act 2019, Ghana’s Data Protection Act 2012 and other applicable national laws. You may complain to the Nigeria Data Protection Commission, South Africa’s Information Regulator, Kenya’s Office of the Data Protection Commissioner, Ghana’s Data Protection Commission, or the data protection authority in your country.</p>

        <h3 id="asia">Asia</h3>
        <p>We handle personal information in line with applicable laws, including India’s Digital Personal Data Protection Act 2023, Singapore’s Personal Data Protection Act 2012, Japan’s Act on the Protection of Personal Information, South Korea’s Personal Information Protection Act, the Philippines’ Data Privacy Act of 2012, Hong Kong’s Personal Data (Privacy) Ordinance, and the data protection laws of Indonesia, Malaysia, Thailand and the United Arab Emirates.</p>
        <p>Contact <ContactEmail /> first, including for grievances under Indian law. If you are not satisfied, you may complain to your local regulator, such as the Data Protection Board of India, Singapore’s Personal Data Protection Commission, Japan’s Personal Information Protection Commission, South Korea’s Personal Information Protection Commission, the Philippines’ National Privacy Commission or Hong Kong’s Office of the Privacy Commissioner for Personal Data.</p>

        <h3 id="elsewhere">Everywhere else</h3>
        <p>If you live elsewhere, you have the rights your local law gives you, and we will respect them. Contact us to use them.</p>
      </Section>

      <Section id="changes" title="12. Changes to this notice">
        <p>We will update this notice as BitoCard develops, and in particular before we launch accounts, payments or transactions. We will change the “last updated” date and, where the changes are significant, give notice in a prominent way.</p>
      </Section>

      <Section id="contact" title="13. Contact us">
        <p>Email <ContactEmail /> with any question or request about your personal information.</p>
      </Section>
    </LegalPage>
  );
}
