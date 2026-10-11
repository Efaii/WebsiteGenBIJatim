[Skip to content](https://github.com/advisories/GHSA-cjq9-62q9-8jv4#start-of-content)

You signed in with another tab or window. [Reload](https://github.com/advisories/GHSA-cjq9-62q9-8jv4) to refresh your session.You signed out in another tab or window. [Reload](https://github.com/advisories/GHSA-cjq9-62q9-8jv4) to refresh your session.You switched accounts on another tab or window. [Reload](https://github.com/advisories/GHSA-cjq9-62q9-8jv4) to refresh your session.Dismiss alert

{{ message }}

## Next.js has Server-Side Request Forgery in Image Optimization

High severity

GitHub Reviewed

Published
last weekSep 30, 2026
in
[vercel/next.js](https://github.com/vercel/next.js)

•
Updated 3 days agoOct 7, 2026

## Package

npmnext
( [npm](https://github.com/advisories?query=ecosystem%3Anpm))


## Affected versions

>= 16.0.0, < 16.3.8

## Patched versions

16.3.8

## Description

## Impact

An attacker-controlled, allow-listed remote URL can lead to server-side request forgery (e.g. to private IPs) during Image Optimization.

## Workaround

Audit allow-listed remote URLs in `images.remotePatterns` (see [https://nextjs.org/docs/app/getting-started/images#remote-images](https://nextjs.org/docs/app/getting-started/images#remote-images)) for hosts that may not be trusted with their DNS entries. If no `images.remotePatterns` are configured, your app is not affected.

### References

- [GHSA-cjq9-62q9-8jv4](https://github.com/vercel/next.js/security/advisories/GHSA-cjq9-62q9-8jv4 "GHSA-cjq9-62q9-8jv4")
- [https://nvd.nist.gov/vuln/detail/CVE-2026-94483](https://nvd.nist.gov/vuln/detail/CVE-2026-94483)
- [vercel/next.js@ `e002ad6`](https://github.com/vercel/next.js/commit/e002ad68bd676bb0ed0c87bb22e3590304763e0b)
- [https://github.com/vercel/next.js/releases/tag/v16.3.8](https://github.com/vercel/next.js/releases/tag/v16.3.8)

[![@eps1lon](https://avatars.githubusercontent.com/u/12292047?s=40&v=4)](https://github.com/eps1lon)[eps1lon](https://github.com/eps1lon)
published to
[vercel/next.js](https://github.com/vercel/next.js/security/advisories/GHSA-cjq9-62q9-8jv4) last weekSep 30, 2026

Published by the [National Vulnerability Database](https://nvd.nist.gov/vuln/detail/CVE-2026-94483) last weekOct 2, 2026

Published to the GitHub Advisory Database
3 days agoOct 7, 2026

Reviewed
3 days agoOct 7, 2026

Last updated
3 days agoOct 7, 2026

### Severity

High

8.3

# CVSS overall score

This score calculates overall vulnerability severity from 0 to 10 and is based on the Common Vulnerability Scoring System (CVSS).

/ 10

#### CVSS v4 base metrics

##### Exploitability Metrics

Attack Vector
Network

Attack Complexity
High

Attack Requirements
Present

Privileges Required
None

User interaction
None

##### Vulnerable System Impact Metrics

Confidentiality
High

Integrity
Low

Availability
None

##### Subsequent System Impact Metrics

Confidentiality
None

Integrity
None

Availability
None

Learn more about base metrics

# CVSS v4 base metrics

##### Exploitability Metrics

Attack Vector:This metric reflects the context by which vulnerability exploitation is possible. This metric value (and consequently the resulting severity) will be larger the more remote (logically, and physically) an attacker can be in order to exploit the vulnerable system. The assumption is that the number of potential attackers for a vulnerability that could be exploited from across a network is larger than the number of potential attackers that could exploit a vulnerability requiring physical access to a device, and therefore warrants a greater severity.

Attack Complexity:This metric captures measurable actions that must be taken by the attacker to actively evade or circumvent existing built-in security-enhancing conditions in order to obtain a working exploit. These are conditions whose primary purpose is to increase security and/or increase exploit engineering complexity. A vulnerability exploitable without a target-specific variable has a lower complexity than a vulnerability that would require non-trivial customization. This metric is meant to capture security mechanisms utilized by the vulnerable system.

Attack Requirements:This metric captures the prerequisite deployment and execution conditions or variables of the vulnerable system that enable the attack. These differ from security-enhancing techniques/technologies (ref Attack Complexity) as the primary purpose of these conditions is not to explicitly mitigate attacks, but rather, emerge naturally as a consequence of the deployment and execution of the vulnerable system.

Privileges Required:This metric describes the level of privileges an attacker must possess prior to successfully exploiting the vulnerability. The method by which the attacker obtains privileged credentials prior to the attack (e.g., free trial accounts), is outside the scope of this metric. Generally, self-service provisioned accounts do not constitute a privilege requirement if the attacker can grant themselves privileges as part of the attack.

User interaction:This metric captures the requirement for a human user, other than the attacker, to participate in the successful compromise of the vulnerable system. This metric determines whether the vulnerability can be exploited solely at the will of the attacker, or whether a separate user (or user-initiated process) must participate in some manner.

##### Vulnerable System Impact Metrics

Confidentiality:This metric measures the impact to the confidentiality of the information managed by the VULNERABLE SYSTEM due to a successfully exploited vulnerability. Confidentiality refers to limiting information access and disclosure to only authorized users, as well as preventing access by, or disclosure to, unauthorized ones.

Integrity:This metric measures the impact to integrity of a successfully exploited vulnerability. Integrity refers to the trustworthiness and veracity of information. Integrity of the VULNERABLE SYSTEM is impacted when an attacker makes unauthorized modification of system data. Integrity is also impacted when a system user can repudiate critical actions taken in the context of the system (e.g. due to insufficient logging).

Availability:This metric measures the impact to the availability of the VULNERABLE SYSTEM resulting from a successfully exploited vulnerability. While the Confidentiality and Integrity impact metrics apply to the loss of confidentiality or integrity of data (e.g., information, files) used by the system, this metric refers to the loss of availability of the impacted system itself, such as a networked service (e.g., web, database, email). Since availability refers to the accessibility of information resources, attacks that consume network bandwidth, processor cycles, or disk space all impact the availability of a system.

##### Subsequent System Impact Metrics

Confidentiality:This metric measures the impact to the confidentiality of the information managed by the SUBSEQUENT SYSTEM due to a successfully exploited vulnerability. Confidentiality refers to limiting information access and disclosure to only authorized users, as well as preventing access by, or disclosure to, unauthorized ones.

Integrity:This metric measures the impact to integrity of a successfully exploited vulnerability. Integrity refers to the trustworthiness and veracity of information. Integrity of the SUBSEQUENT SYSTEM is impacted when an attacker makes unauthorized modification of system data. Integrity is also impacted when a system user can repudiate critical actions taken in the context of the system (e.g. due to insufficient logging).

Availability:This metric measures the impact to the availability of the SUBSEQUENT SYSTEM resulting from a successfully exploited vulnerability. While the Confidentiality and Integrity impact metrics apply to the loss of confidentiality or integrity of data (e.g., information, files) used by the system, this metric refers to the loss of availability of the impacted system itself, such as a networked service (e.g., web, database, email). Since availability refers to the accessibility of information resources, attacks that consume network bandwidth, processor cycles, or disk space all impact the availability of a system.

CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:L/VA:N/SC:N/SI:N/SA:N

### EPSS score

0.244%

# Exploit Prediction Scoring System (EPSS)

This score estimates the probability of this vulnerability being exploited within the next 30 days.
Data provided by [FIRST](https://www.first.org/epss/).

(14th percentile)

### Weaknesses

WeaknessCWE-918

#### [Server-Side Request Forgery (SSRF)](https://github.com/advisories?query=cwe%3A918)

The web server receives a URL or similar request from an upstream component and retrieves the contents of this URL, but it does not sufficiently ensure that the request is being sent to the expected destination.
[Learn more on MITRE.](https://cwe.mitre.org/data/definitions/918.html)

### CVE ID

CVE-2026-94483


### GHSA ID

GHSA-cjq9-62q9-8jv4

### Source code

[vercel/next.js](https://github.com/vercel/next.js)

See something to contribute?
[Suggest improvements for this vulnerability](https://github.com/advisories/GHSA-cjq9-62q9-8jv4/improve).


You can’t perform that action at this time.