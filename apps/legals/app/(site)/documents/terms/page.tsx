import Link from "next/link";
import { legalEntities } from "@bitocard/ui/legal";
import { ContactEmail, EntityTable, LegalPage, Section } from "@/components/legal";
import { pageMetadata } from "@/components/seo";

const seo = { title: "Terms of use", description: "The terms for using BitoCard websites: acceptable use, intellectual property and governing law for Europe, the Americas, Africa and Asia.", path: "/documents/terms" };

export const metadata = pageMetadata(seo);

export default function TermsOfUse() {
  return (
    <LegalPage
      seo={seo}
      intro={<p>These terms apply when you use the BitoCard websites. By using them, you agree to these terms. If you do not agree, please do not use the websites.</p>}
    >
      <Section id="who" title="1. Who we are">
        <p>The BitoCard websites are operated by companies in the Golojan group. Your agreement is with the company for your region.</p>
        <EntityTable caption="Contracting entity by region" />
        <p>If your region is not listed, your agreement is with Golojan Technologies LLC. In these terms, “we”, “us” and “our” mean that company.</p>
      </Section>

      <Section id="coming-soon" title="2. BitoCard is coming soon">
        <p>You can create a customer account on our store at bitocard.com. Buying on the store opens country by country: before you can pay in your country, our terms of sale (delivery, refunds and the company you buy from) will be published here and shown before you pay. Until then, BitoCard does not offer wallets, payments, or the purchase, sale or trade of gift cards, airtime, data or any other product in your country.</p>
        <ul>
          <li>Until our terms of sale apply in your country, nothing on these websites is an offer to sell, buy or trade anything.</li>
          <li>Storefront images and previews are illustrative. They do not show live products, prices or availability.</li>
          <li>Planned features, products, markets, timings and prices may change or may not launch. Availability will vary by country and depends on local law, regulatory approval, payment and verification arrangements, and supplier coverage.</li>
          <li>Setup times, including our five-minute store setup goal, are goals, not promises. Verification, funding and readiness to take orders may take longer.</li>
        </ul>
        <p>BitoCard does not offer crypto wallets or crypto trading. Spin and win, a free promotion, follows section 4.</p>
        <p>VPN access is not sold in any country yet either. Section 5 sets out its terms for when it is.</p>
        <p>BitoCard does not run a marketplace where people buy and sell items to each other, or let resellers sell other sellers&apos; listings.</p>
        <p>When a service launches, it will be governed by separate terms, such as our <Link href="/documents/reseller-terms">reseller terms</Link> and customer terms of sale, which you will need to accept before using it.</p>
      </Section>

      <Section id="problems" title="3. Problems with an order">
        <p>If something is wrong with an order you bought on a BitoCard store (for example a code does not work, or you were charged but not delivered), report it from the order&apos;s page in your account: choose &ldquo;Report a problem with this order&rdquo; and tell us what happened. You can follow it and reply under &ldquo;Your disputes&rdquo;.</p>
        <ul>
          <li><strong>The store answers first.</strong> If you bought from a reseller&apos;s store, that store investigates your problem and replies to you. It can resolve it with you, or pass it to BitoCard with its findings.</li>
          <li><strong>BitoCard decides what it is passed.</strong> BitoCard reviews the problem and the store&apos;s findings and decides. It may ask the store for more information first. If you bought from BitoCard&apos;s own store, BitoCard handles your problem from the start.</li>
          <li><strong>Refunds go back to how you paid.</strong> If you are refunded, the money returns to the card, bank account or mobile money wallet you paid with. Banks and mobile money providers can take a few days to show it.</li>
        </ul>
        <p>We tell you by email or in your account when your problem has a reply or a decision. Reporting a problem does not affect your statutory rights as a consumer, or your right to dispute a card payment with your bank. If you dispute a payment with your bank, we may share your order&apos;s details with the payment provider and the store to respond to it.</p>
        <h3 id="bank-deposits">Adding money by bank deposit</h3>
        <p>Where we offer it in your country, you can add money to your wallet by paying cash into, or transferring to, our own bank account (Golojan&apos;s), instead of paying online.</p>
        <ul>
          <li><strong>Use the reference we give you.</strong> We show the account and a reference for each request. Write the reference on the deposit slip or as the transfer&apos;s description, and pay within 72 hours of asking. Then tell us you sent it, with the name the money came from.</li>
          <li><strong>We add it once it arrives.</strong> Nothing is added until we see the money in our account, usually within a working day. We add what actually arrived: if it is less or more than you asked, that is what we add.</li>
          <li><strong>If we cannot match it,</strong> we tell you why. Contact us with the slip or the transfer&apos;s receipt if you paid and it was not added.</li>
          <li>Money added this way is wallet money like any other: you can spend it in the store, or withdraw it as described below once the hold has passed.</li>
        </ul>
        <h3 id="withdrawals">Withdrawing wallet money</h3>
        <p>Where we offer it, you can take money out of your wallet as a Tremendous reward, emailed to you, and then choose how to take it (for example a Visa prepaid card or a gift card) on Tremendous&apos;s pages under Tremendous&apos;s terms and, for prepaid cards, the issuing bank&apos;s.</p>
        <ul>
          <li><strong>What you can withdraw.</strong> Money you added (by card, mobile money, your account number or a bank deposit) and money from selling gift cards or airtime, once the payout hold shown on the Withdraw page has passed since it arrived. Bonuses, Spin and win rewards and refunds can only be spent, and they are spent first.</li>
          <li><strong>Before you can withdraw.</strong> Your email must be confirmed and your identity checked. The reward is emailed only to the email address you sign in with, in your verified name. For your security, withdrawals start 24 hours after you set this up, and each one needs your transaction PIN.</li>
          <li><strong>Minimums and currencies.</strong> Each withdrawal must be at least the minimum shown, and is sent in your wallet&apos;s currency. What you can choose, its value in other currencies and where a card is accepted are decided by Tremendous and may change.</li>
          <li><strong>Once it is sent.</strong> A reward Tremendous has issued is yours and cannot be reversed by us. If Tremendous declines or cancels it, the money comes back to your wallet. If the reward&apos;s email cannot be delivered, you can have it sent again; if it still cannot be delivered and has not been redeemed, we may cancel it and return the money to your wallet.</li>
          <li><strong>Misuse.</strong> We may refuse or hold a withdrawal, or ask for more information, where we suspect fraud, a payment that may be reversed, or use of the wallet only to move money. Our fraud controls apply to withdrawals as to everything else.</li>
        </ul>
        <h3 id="help">Help, chat and AI assistants</h3>
        <p>You can ask a store a question from your account (&ldquo;Help &amp; support&rdquo;) or chat with it. The store answers first and can pass your question to BitoCard.</p>
        <ul>
          <li><strong>Some stores use an AI assistant.</strong> It always says it is an AI assistant, may answer your chat or your question, and can make mistakes. It cannot make refunds, promises or decisions about your money: those are made by the store and BitoCard, through &ldquo;Report a problem&rdquo; on your order.</li>
          <li><strong>You can ask for a person at any time</strong> (&ldquo;Talk to a person&rdquo;), and the assistant hands over by itself when it should.</li>
          <li><strong>Never send codes, PINs, passwords or card numbers</strong> in a chat or question. Neither a store nor BitoCard will ask for them, and the assistant hides them if you do.</li>
        </ul>
      </Section>

      <Section id="spin" title="4. Spin and win">
        <p>Where we run it, Spin and win is a free BitoCard promotion: nothing is bought to take part. These rules apply:</p>
        <ul>
          <li>Where free public spins are open, you may take the number of visitor spins shown (six unless we set another number for your country) before signing in. We keep the results against a random browser claim for 30 days. Create an account or sign in on that browser to claim the total into one of your store wallets. A visitor claim is once only, cannot be transferred, and is removed if it has expired, the account has already started this promotion, or the account has already used that day&apos;s registered spins.</li>
          <li>Spin and win runs only in the countries where we have set it up. In each, the wheel&apos;s 10 prizes and the most each person can win in all are set by us in that country&apos;s currency and shown on the wheel.</li>
          <li>Each person can win that most in all, whichever stores they use: an email address that has had it at one store cannot have it again at another. Opening other accounts to take part again is not allowed. We may let some or all of the people who have won it take part again, each to win it again; we decide when, and nobody is owed it.</li>
          <li>You can spin as many times a day as the store shows, two unless we change it for your country (days start at midnight UTC), until your wins reach that most; then your spins stop. There is no set number of spins. Each spin lands on one of the wheel&apos;s prizes picked at random by our system, among those that still fit what you can win, and wins that amount. The wheel shows only amounts that can be won, and your wins add up to exactly the most you can win.</li>
          <li>Wins are credited at once to your Spin and win rewards with us, in your country&apos;s currency. Rewards won before 1 December 2026 were in US dollars and stay so; if you had started before then, what you had won counts towards your country&apos;s amount in the same proportion.</li>
          <li>Rewards are store credit: they cannot be withdrawn, transferred or paid out to a bank. You can move them into any of your store wallets, as they are or in that wallet&apos;s currency at our exchange rate for wallets, rounded down and shown before you confirm, and spend them there on the store&apos;s products like any wallet money (rewards moved into a wallet stay spend only).</li>
          <li>You need a customer account with a confirmed email address, at a store that is open. Test stores pay test rewards with no value.</li>
          <li>We may end or change the promotion at any time, without affecting what you have already won: rewards you hold can still be moved into your wallet after it ends. We may take back rewards gained by breaking these rules.</li>
        </ul>
      </Section>

      <Section id="promotions" title="4a. Promotions and referrals">
        <p>On bitocard.com and BitoCard&apos;s app (never on a store run by a reseller) we may run these promotions, each only while we switch it on and in the countries we choose. The amounts and dates are those shown on the site or in the app at the time.</p>
        <ul>
          <li><strong>Welcome bonus.</strong> When you create an account and confirm your email address, we may add a welcome bonus to your US dollar wallet. The amount can differ between signing up on the website and in the app. Each person can have it once, ever: an email address that has had it cannot have it again, even on a new account.</li>
          <li><strong>Top-up bonus.</strong> While a top-up bonus runs, each time money you add to your wallet (by card, mobile money, a transfer to your account number or a bank deposit) is confirmed, we add the percentage shown of that amount to the same wallet, up to the most shown for one top-up. It applies only to top-ups confirmed between its start and end.</li>
          <li><strong>Referral bonus.</strong> You can invite people with your own link or code. When someone signs up with it and confirms their email address, we add the referral bonus shown to your US dollar wallet, once for each person. There is a limit to how many referral bonuses one person can receive in a day, and may be a limit in all. Inviting yourself, or people who are not real and separate people, does not count.</li>
          <li><strong>Store credit.</strong> Every bonus is store credit in your wallet: you spend it on the store&apos;s products like any wallet money, and it cannot be withdrawn, transferred or paid out to a bank.</li>
          <li><strong>Fair use.</strong> We may refuse, hold back or take back any bonus we believe was obtained by breaking these rules, such as with fake, duplicate or shared accounts, automated sign-ups, or a payment that is later reversed or charged back.</li>
          <li><strong>Changes.</strong> We may change or end any promotion at any time, without affecting bonuses already added to your wallet.</li>
        </ul>
      </Section>

      <Section id="vpn" title="5. VPN access">
        <p>This section applies only where we sell VPN access. <strong>We do not sell it in any country yet.</strong> We will offer it country by country, only where we may lawfully sell it, and a store may choose not to sell it. Where it is not on sale to you, nothing in this section is an offer.</p>

        <h3 id="vpn-what">What you buy</h3>
        <ul>
          <li>Access to a VPN service for a fixed term of 30 days, used through the VPN apps and settings shown on your order, on up to the number of devices shown when you buy (10 at present) at the same time.</li>
          <li>BitoCard sells it to you, whichever store you buy from, and a VPN network provider runs the service for us. You get a username and password for it on your order&apos;s page.</li>
          <li>It is for you and the people in your household. You must not sell, share publicly or give away your sign-in details.</li>
        </ul>

        <h3 id="vpn-term">When it starts and ends</h3>
        <ul>
          <li>Access starts when your sign-in details are ready, usually within minutes of paying. It lasts at least 30 full days and ends at midnight UTC after that, at the time shown on your order&apos;s page.</li>
          <li><strong>It never renews automatically</strong> and we never charge you again for it. To keep using a VPN after it ends, buy VPN access again: each purchase is a new access with new sign-in details.</li>
          <li>You can change your password on your order&apos;s page while your access is active. Every device using the old password is then signed out.</li>
        </ul>

        <h3 id="vpn-refunds">Cancelling and refunds</h3>
        <ul>
          <li><strong>If we cannot set up your access</strong>, the order fails and you are refunded in full, the way you paid.</li>
          <li><strong>Before your sign-in details are first shown to you</strong>, you can cancel within 14 days of buying and be refunded in full: report a problem with the order (section 3).</li>
          <li><strong>Once they have been shown to you</strong>, the service has started at your request and, where the law allows, you can no longer cancel it just because you change your mind. If the VPN does not work for you and neither the store nor BitoCard can fix it, you will be refunded in full.</li>
          <li>Refunds go back the way you paid, and a refund ends your access straight away.</li>
          <li>This does not affect your statutory rights as a consumer.</li>
        </ul>

        <h3 id="vpn-limits">What a VPN does and does not do</h3>
        <ul>
          <li>A VPN is designed to encrypt the connection between your device and the VPN server, and to show the websites you visit the server&apos;s address instead of yours. It does not make you anonymous, does not protect you from viruses, scams or the websites and apps you use, and does not stop the websites you sign in to from knowing who you are.</li>
          <li>We do not promise any speed or server location, or that a particular website, app or streaming service will work through it. Some services refuse VPN connections.</li>
          <li>Using a VPN is restricted or illegal in some countries. You are responsible for using it lawfully where you are.</li>
        </ul>

        <h3 id="vpn-use">What you must not do</h3>
        <p>You must not use VPN access to break the law, or to:</p>
        <ul>
          <li>send spam, run scams or phishing, or commit fraud;</li>
          <li>attack, scan or gain unauthorised access to any system or network, or spread malware;</li>
          <li>share or obtain material that sexually exploits children, or any other illegal content;</li>
          <li>infringe anyone&apos;s copyright or other rights;</li>
          <li>harass or threaten anyone;</li>
          <li>overload the service, or resell or share access beyond your household.</li>
        </ul>
        <p>If you do, or if the VPN network provider reports abuse of your access, we may suspend or end it without a refund, and report it to the authorities where the law requires it. If we suspend your access by mistake, we will restore it, or refund you in full if you prefer. If the service stops for good for reasons that are not your fault, you will be refunded in full.</p>
      </Section>

      <Section id="airtime" title="5a. The airtime exchange">
        <p>Where we run it, on bitocard.com, you can sell us airtime you will not use and buy airtime from us for less than its face value. Each network&apos;s rates, and how much airtime we hold, are shown to everyone. These rules apply:</p>
        <h3 id="airtime-selling">Selling us airtime</h3>
        <ul>
          <li>You can keep up to five mobile numbers on your account, each confirmed by a code we text to it, and choose one as your default. You may sell only airtime on your own line: one of those confirmed numbers, the one you choose for the sale.</li>
          <li><strong>Airtime sent from a number that is not confirmed on your account, or not the number you chose for the sale, cannot be matched to you. It is not paid for or refunded, it is lost, and it cannot be claimed later.</strong></li>
          <li>You send it with your network&apos;s own transfer service, to the number we give you for that sale, within an hour. Airtime sent to the wrong number or network, or for a different amount, may be lost; we will try to help but cannot promise to recover it.</li>
          <li>Once it arrives, we pay you the rate shown when you started, into your BitoCard wallet, after a hold (24 hours unless shown otherwise). You can spend it in our store, or withdraw it once the payout hold has passed (see Withdrawing wallet money).</li>
          <li>If the network reverses the transfer during the hold (for example because the line was reported stolen), nothing is paid. If airtime you sold us is later found to be stolen or obtained by fraud, we may take back what we paid and close your account.</li>
          <li>There are limits on how much you can sell in a day, set per network, and they are lower for new sellers until a few of their sales are complete. Your limits are shown before you sell.</li>
          <li>If you say you sent airtime and it never arrives, or the network reverses a transfer you made, that is a strike. Three strikes within 90 days pause your selling until we have looked at your sales; you can ask us to on Help &amp; support.</li>
        </ul>
        <h3 id="airtime-buying">Buying airtime from us</h3>
        <ul>
          <li>You see the price before you pay. It is paid from your wallet and held until the airtime is sent.</li>
          <li>We send it only to one of the numbers confirmed on your account, the one you choose, on the network you choose, within an hour. If we cannot, the whole price goes back to your wallet.</li>
          <li>Check the network before paying: airtime sent to the number you chose cannot be taken back.</li>
        </ul>
        <p>We may change the rates and limits at any time; a change never affects a sale or purchase already started. We may pause the exchange, or a network, at any time.</p>
      </Section>

      <Section id="no-advice" title="6. No financial advice">
        <p>Nothing on these websites is financial, investment, legal or tax advice, and we do not promise any level of income or profit from reselling.</p>
      </Section>

      <Section id="use" title="7. Using the websites">
        <p>You may use the websites for lawful, personal or business information purposes. You must not:</p>
        <ul>
          <li>break any law or anyone’s rights while using them;</li>
          <li>attempt to gain unauthorised access to, disrupt, overload or damage the websites or the systems behind them;</li>
          <li>introduce malware, or probe, scan or test for vulnerabilities without our written permission;</li>
          <li>scrape or copy content in bulk, or use automated means to access the websites other than standard search engine indexing;</li>
          <li>pretend to be BitoCard or the Golojan group, or claim a relationship with us that does not exist.</li>
        </ul>
        <p>If you believe you have found a security vulnerability, please report it to <ContactEmail />.</p>
      </Section>

      <Section id="ip" title="8. Intellectual property">
        <p>The BitoCard name and logo, and the text, design and code of these websites, belong to the Golojan group or its licensors and are protected by intellectual property laws. You may view and share links to our pages, but you may not copy, adapt or use our brand or content for commercial purposes without our written permission.</p>
        <p>Other product and brand names, including gift card brands, belong to their owners. Their mention does not imply endorsement or a relationship with us.</p>
      </Section>

      <Section id="links" title="9. Links to other websites">
        <p>Where we link to other websites, we do so for convenience. We do not control them and are not responsible for their content or practices.</p>
      </Section>

      <Section id="availability" title="10. Availability and changes">
        <p>We may change, suspend or withdraw any part of the websites at any time. We do not guarantee that they will always be available, uninterrupted or free from errors.</p>
      </Section>

      <Section id="liability" title="11. Our responsibility to you">
        <p>We provide the websites free of charge and “as is”. To the extent the law allows, we make no warranties about their content, accuracy or availability.</p>
        <p>To the extent the law allows, we are not liable for any indirect or consequential loss, or for loss of profit, revenue, business or data, arising from your use of the websites or your reliance on their content.</p>
        <p>Nothing in these terms limits or excludes liability that cannot be limited or excluded by law, including liability for death or personal injury caused by negligence, or for fraud. Nothing in these terms affects your statutory rights as a consumer.</p>
      </Section>

      <Section id="law" title="12. Governing law and disputes">
        <p>These terms are governed by the law that applies to the company you contract with:</p>
        <ul>
          {legalEntities.map(entity => (
            <li key={entity.name}><strong>{entity.name}</strong>: {entity.governingLaw}, with disputes heard by {entity.courts}.</li>
          ))}
        </ul>
        <p>If you are a consumer, you keep the protection of the mandatory laws of the country where you live. You may also bring proceedings in your local courts where your local law allows it. This includes consumers in the European Union, Scotland, Northern Ireland and Quebec.</p>
        <p>Before starting formal proceedings, please contact us at <ContactEmail /> so we can try to resolve the issue.</p>
      </Section>

      <Section id="general" title="13. General">
        <p>If any part of these terms is found to be unenforceable, the rest remains in effect. If we do not enforce a term straight away, we can still enforce it later. We may update these terms; the version on this page at the time you use the websites applies. Our <Link href="/documents/privacy">privacy notice</Link> and <Link href="/documents/cookies">cookie notice</Link> explain how we handle personal information.</p>
      </Section>

      <Section id="contact" title="14. Contact us">
        <p>Email <ContactEmail /> with any question about these terms.</p>
      </Section>
    </LegalPage>
  );
}
