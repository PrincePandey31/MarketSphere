# Five-minute demonstration

Record only features that actually work on the submitted commit. Use synthetic records and do not show tokens, passwords or .env files. If checkout payment is disabled on the public deployment, show the local sandbox or isolated test instead and explain why.

| Time | Screen and narration |
| --- | --- |
| 0:00–0:30 | Homepage: “Hi, I am Prince Pandey. This is MarketSphere, a multi-vendor commerce platform with inventory consistency and AI-assisted product discovery. I used Next.js, Express, PostgreSQL, Redis and FastAPI.” |
| 0:30–1:20 | Seller dashboard: “A seller can manage products, variants and warehouse stock. Administrator approval and ownership checks are enforced by the backend.” Show a published SKU and stock. |
| 1:20–2:10 | Customer view: “Customers can browse, add a variant to the cart and place an order. Checkout reserves inventory using database transactions.” Show order status. Explain sandbox-only fulfillment. |
| 2:10–3:05 | AI assistant and agent: “The discovery service ranks products and retrieves catalog evidence using pgvector. The shopping agent proposes a cart change and waits for explicit approval.” Show source and approve once; show fallback if no model configured. |
| 3:05–4:05 | Terminal and evidence: “The capstone checks concurrent purchases of the last item and repeated payment and refund requests. I use isolated test containers and a recovery drill.” Show actual results; disclose any failure rather than claiming success. |
| 4:05–5:00 | GitHub and deployment: “Docker runs the services behind Nginx. GitHub Actions runs quality checks before image builds. The demo is self-hosted over HTTPS using Tailscale Funnel; it depends on my host remaining online. Payments are simulated and the AI has a deterministic fallback.” Show actual live URL, readiness, and CI status. |

After recording, open the share link in a private browser and verify the evaluator can view it. Copy the actual share URL into the submission form.
