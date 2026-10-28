# VPS and network pricing

Pricing checked 28 October 2026. Hostinger Nigeria pages show NGN; Cloudflare and DigitalOcean show USD. Prices are time-sensitive and checkout may add tax or use a different offer/term.

## What do Hostinger KVM 2 and KVM 4 cost?

### Takeaway
Hostinger's Nigeria VPS page currently lists KVM 2 at ₦11,590/month and KVM 4 at ₦15,890/month on the displayed promotional term; their stated two-year renewal rates are ₦17,290/month and ₦34,590/month respectively. It is a prepaid two-year commitment at the displayed offer (₦278,160 for KVM 2; ₦381,360 for KVM 4); verify the exact cart total and tax before purchase.

### Cited Findings
- The Nigeria VPS pricing page lists KVM 2 at ₦11,590/month and KVM 4 at ₦15,890/month, with a 24-month initial charge shown as ₦270,960 for KVM 2 in one product page / ₦278,160 in others and ₦381,360 for KVM 4; renewals are ₦17,290/month and ₦34,590/month for the same term. The KVM 2 offer is inconsistent across Hostinger Nigeria product pages (₦11,290 vs ₦11,590); use the checkout total as authoritative. [Hostinger Nigeria VPS](https://www.hostinger.com/ng/vps-hosting), [Hostinger Nigeria Home Assistant VPS](https://www.hostinger.com/ng/vps/home-assistant-hosting), [Hostinger Nigeria Dokploy VPS](https://www.hostinger.com/ng/vps/dokploy-hosting)
- KVM 2 includes 2 vCPU, 8 GB RAM, 100 GB NVMe, and 8 TB bandwidth; KVM 4 includes 4 vCPU, 16 GB RAM, 200 GB NVMe, and 16 TB bandwidth. Each has one IPv4 and IPv6 address. [Hostinger plan parameters](https://support.hostinger.com/en/articles/6976044-parameters-and-limits-of-hosting-plans-in-hostinger)
- Hostinger says the monthly price is the total plan price divided by the plan term and all plans are paid upfront. [Hostinger Nigeria VPS](https://www.hostinger.com/ng/vps-hosting)
- Hostinger's VPS server locations listed are in Europe, Asia, North America, and South America; the published list does not include Nigeria or Africa. VPS location is selected at purchase and is fixed afterward. [Hostinger server locations](https://www.hostinger.com/support/1583267-where-are-hostinger-servers-located/)

### Inferences
- Budget for the renewal price, not the first-term promotion, when comparing long-term operating cost. The KVM 2 price discrepancy means the checkout page should be screenshotted/confirmed before committing.
- Because this is a Nigerian service, Hostinger's lack of a listed African VPS region may affect latency. Measure from target users/networks before choosing a region; do not infer lowest latency just from geography.

### Gaps
- The pages do not make clear whether the displayed NGN totals include Nigerian VAT or card/bank foreign-currency fees. The KVM 2 displayed two-year price also differs between Hostinger pages.

## What can provide a load balancer in front of Hostinger?

### Takeaway
Cloudflare Load Balancing can use public IPs or hostnames as endpoints, so it is the clearest fit if you want to keep Hostinger VPS instances and add health-based DNS steering. The published starting cost is $5/month, including two origins and 500,000 load-balancing DNS queries; extra query usage, faster/more distributed health checks, or geographic steering can add cost. DigitalOcean's $12/month load balancer is tied to DigitalOcean Droplet backends, so it is not the straightforward option for Hostinger origins.

### Cited Findings
- Cloudflare lists a $5 monthly base for up to two origins; the first 500,000 DNS queries are included and subsequent blocks of 500,000 cost $0.50. Its pricing page states that a 60-second health-check interval and one monitor region are included; 30-second checks add $10/month, 15-second checks add $15/month, and more regions cost extra. [Cloudflare Load Balancing pricing](https://www.cloudflare.com/en-ca/application-services/products/analytics/)
- Cloudflare docs allow endpoints to be public IPs or public hostnames. [Cloudflare endpoint pools](https://developers.cloudflare.com/load-balancing/pools/create-pool/), [Cloudflare API origin address](https://developers.cloudflare.com/api/resources/load_balancers/)
- Cloudflare describes failover among healthy endpoints and active monitoring. [Cloudflare Load Balancing](https://developers.cloudflare.com/load-balancing/)
- DigitalOcean load balancers start at $12/month per node. Its quickstart requires choosing backend Droplets; its documentation describes these as the backend resources. [DigitalOcean LB pricing](https://www.digitalocean.com/pricing/load-balancers), [DigitalOcean LB quickstart](https://docs.digitalocean.com/products/networking/load-balancers/getting-started/quickstart/)
- DigitalOcean says its load balancer pricing is monthly flat pricing and taxes may apply depending on country. [DigitalOcean LB pricing](https://www.digitalocean.com/pricing/load-balancers)

### Inferences
- Cloudflare is the practical choice for a Hostinger-based setup because the origins can be public IPs/hostnames without moving compute providers. It is DNS-based service steering, not a private in-network Hostinger load balancer.
- A load balancer in front of only one VPS can monitor it and report health, but it cannot fail over to an available second app server. Actual availability improvement requires at least two origins and an architecture that shares or replicates required state.
- DigitalOcean's native LB should be evaluated as part of a move of the app servers to DigitalOcean, not as a $12 add-on to Hostinger; backend eligibility and network configuration should be confirmed in the account before any hybrid design.

### Gaps
- Cloudflare's product pricing is shown in USD and usage/feature charges can depend on the exact configuration. Confirm the current Load Balancing quote/add-ons in the account dashboard before enabling it.
- Hostinger's current public pages did not establish whether the account includes a native VPS load-balancer product. I found no such item in the published plan details used here.

## What does a load-balanced Hostinger design actually require?

### Takeaway
For this project, the cost of high availability is not just the load balancer. The repository's Hostinger Docker deployment puts the API, PostgreSQL, and Valkey services in one Compose stack; a second API VM will not protect the service if the database or cache remains a single failure point. The true HA bill also includes redundant stateful services, shared upload/recording storage, backups, monitoring, and the operational work to test failover.

### Cited Findings
- Hostinger KVM VPS gives one VPS one public IPv4/IPv6 address and the plan parameters are fixed. [Hostinger plan parameters](https://support.hostinger.com/en/articles/6976044-parameters-and-limits-of-hosting-plans-in-hostinger)
- Cloudflare steering can send traffic among healthy endpoints. [Cloudflare endpoint pools](https://developers.cloudflare.com/load-balancing/pools/create-pool/)
- DigitalOcean describes load balancing as distributing traffic across multiple backend resources to reduce dependence on any single server, cluster, or region. [DigitalOcean load balancer quickstart](https://docs.digitalocean.com/products/networking/load-balancers/getting-started/quickstart/)

### Inferences
- A basic current single-VPS footprint can avoid a paid load balancer entirely: the VPS is the origin and Cloudflare Free DNS/proxy can front web traffic, but it does not make the app tier highly available. Cloudflare's product page shows a Free plan at $0/month and Load Balancing as a separately priced add-on starting at $5/month. [Cloudflare plans](https://www.cloudflare.com/plans/)
- A minimum two-app-node configuration would cost at least two VPS subscriptions plus Cloudflare LB. At the displayed promotional rate, two KVM 2s are ₦23,180/month before the LB, but use renewal budgeting of ₦34,580/month for the pair; with a $5/month LB this is a mixed-currency total and still excludes database/cache redundancy and storage. For KVM 4, two are ₦31,780/month promotional or ₦69,180/month at renewal, before the LB.
- Since the Hostinger VPS location list is outside Africa, compare regional latency and consider a provider with an African region or a nearer tested region if rider and driver experience is poor. [Hostinger server locations](https://www.hostinger.com/support/1583267-where-are-hostinger-servers-located/)

### Gaps
- This is a compute/network pricing comparison, not a full HA design or performance capacity estimate. It does not include managed database, object storage, SMS, Firebase, maps, payment-provider, email, monitoring, backup storage, or domain costs; those are covered in adjacent research notes.
- No Hostinger load-balancer service price was found on the official pages consulted.
