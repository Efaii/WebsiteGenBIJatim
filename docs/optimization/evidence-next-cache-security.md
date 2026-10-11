[Skip to content](https://github.com/advisories/GHSA-4jqv-mc3x-m676#start-of-content)

You signed in with another tab or window. [Reload](https://github.com/advisories/GHSA-4jqv-mc3x-m676) to refresh your session.You signed out in another tab or window. [Reload](https://github.com/advisories/GHSA-4jqv-mc3x-m676) to refresh your session.You switched accounts on another tab or window. [Reload](https://github.com/advisories/GHSA-4jqv-mc3x-m676) to refresh your session.Dismiss alert

{{ message }}

## Next.js has cache poisoning of SSG and ISR pages in self-hosted applications

Moderate severity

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

>= 15.0.0, < 15.5.27

>= 16.0.0, < 16.3.8

## Patched versions

15.5.27

16.3.8

## Description

Self-hosted Next.js applications that use the Pages Router with statically generated (SSG) or incrementally regenerated (ISR) pages can have a page's cache entry replaced with content from a different route, causing the affected page to serve wrong content to every visitor until the entry is revalidated. Applications deployed on Vercel are not affected.

### References

- [GHSA-4jqv-mc3x-m676](https://github.com/vercel/next.js/security/advisories/GHSA-4jqv-mc3x-m676 "GHSA-4jqv-mc3x-m676")
- [https://nvd.nist.gov/vuln/detail/CVE-2026-94543](https://nvd.nist.gov/vuln/detail/CVE-2026-94543)
- [vercel/next.js@ `52c94ab`](https://github.com/vercel/next.js/commit/52c94abdd2ea5f416f5e8353ea8a2edd3fe311b8)
- [vercel/next.js@ `719e4c6`](https://github.com/vercel/next.js/commit/719e4c67d6e92df60246f95e1d96e2dd60789a52)
- [https://github.com/vercel/next.js/releases/tag/v15.5.27](https://github.com/vercel/next.js/releases/tag/v15.5.27)
- [https://github.com/vercel/next.js/releases/tag/v16.3.8](https://github.com/vercel/next.js/releases/tag/v16.3.8)

[![@eps1lon](https://avatars.githubusercontent.com/u/12292047?s=40&v=4)](https://github.com/eps1lon)[eps1lon](https://github.com/eps1lon)
published to
[vercel/next.js](https://github.com/vercel/next.js/security/advisories/GHSA-4jqv-mc3x-m676) last weekSep 30, 2026

Published by the [National Vulnerability Database](https://nvd.nist.gov/vuln/detail/CVE-2026-94543) last weekOct 2, 2026

Published to the GitHub Advisory Database
3 days agoOct 7, 2026

Reviewed
3 days agoOct 7, 2026

Last updated
3 days agoOct 7, 2026

### Severity

Moderate

6.3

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
None

Integrity
None

Availability
Low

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

CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N

### EPSS score

0.288%

# Exploit Prediction Scoring System (EPSS)

This score estimates the probability of this vulnerability being exploited within the next 30 days.
Data provided by [FIRST](https://www.first.org/epss/).

(20th percentile)

### Weaknesses

WeaknessCWE-524

#### [Use of Cache Containing Sensitive Information](https://github.com/advisories?query=cwe%3A524)

The code uses a cache that contains sensitive information, but the cache can be read by an actor outside of the intended control sphere.
[Learn more on MITRE.](https://cwe.mitre.org/data/definitions/524.html)

### CVE ID

CVE-2026-94543


### GHSA ID

GHSA-4jqv-mc3x-m676

### Source code

[vercel/next.js](https://github.com/vercel/next.js)

See something to contribute?
[Suggest improvements for this vulnerability](https://github.com/advisories/GHSA-4jqv-mc3x-m676/improve).


You can’t perform that action at this time.