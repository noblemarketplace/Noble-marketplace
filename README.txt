NOBLE MARKETPLACE WEBSITE

Files:
- index.html: website structure
- style.css: responsive styling
- script.js: Supabase authentication and active product loading
- config.js: paste your Supabase Project URL and Publishable key here

CONNECT SUPABASE:
1. Open config.js in a text editor.
2. Replace PASTE_YOUR_PROJECT_URL_HERE with your Supabase API URL.
3. Replace PASTE_YOUR_PUBLISHABLE_KEY_HERE with the Supabase Publishable key.
4. Save config.js.
5. Upload all four website files to your web host (for example, Netlify).

SECURITY:
- Never put a Supabase Secret key or service_role key in config.js.
- The current database SQL is an initial foundation, not production-ready.
- Before launch, add and test secure seller-application/admin approval workflows, order creation policies, trusted server-side payment processing, and privacy/consumer-protection terms.
- Product publishing is restricted to accounts whose profile is already approved as a seller.
- Seller application and checkout are not yet implemented; no real payments or orders are processed.

For local testing, open index.html in a browser. Some browsers restrict local file behavior; hosting the files on Netlify is recommended.
