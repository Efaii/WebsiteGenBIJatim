[Skip to content](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j#start-of-content)

You signed in with another tab or window. [Reload](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j) to refresh your session.You signed out in another tab or window. [Reload](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j) to refresh your session.You switched accounts on another tab or window. [Reload](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j) to refresh your session.Dismiss alert

{{ message }}

## Next.js: Remote Code Execution in next/og ImageResponse

Critical severity

GitHub Reviewed

Published
3 weeks agoSep 22, 2026
in
[vercel/next.js](https://github.com/vercel/next.js)

•
Updated last weekSep 30, 2026

## Package

npmnext
( [npm](https://github.com/advisories?query=ecosystem%3Anpm))


## Affected versions

>= 16.2.0, < 16.3.6

## Patched versions

16.3.6

## Description

## Impact

The Node.js `ImageResponse` implementation from `next/og` is affected by an upstream vulnerability. This can lead to remote code execution.

Affected applications pass attacker-controlled values into SVG content, attributes, or styles during image generation:

```
import { ImageResponse } from 'next/og'

export async function GET(request: Request) {
  const value = new URL(request.url).searchParams.get('value') ?? ''

  return new ImageResponse(
    <svg width="1200" height="630">
      <title>{value}</title>
    </svg>
  )
}
```

Applications using the Edge `ImageResponse` implementation, or applications that do not pass attacker-controlled values into SVG content, attributes, or styles, are not affected.

## Workaround

If upgrading is not immediately possible, do not pass attacker-controlled values into SVG content, attributes, or styles rendered by the Node.js `ImageResponse` implementation from `next/og`.

### References

- [GHSA-vcvr-r3jv-pc5j](https://github.com/vercel/next.js/security/advisories/GHSA-vcvr-r3jv-pc5j "GHSA-vcvr-r3jv-pc5j")
- [GHSA-wx4j-mvgx-mqwp](https://github.com/vercel/satori/security/advisories/GHSA-wx4j-mvgx-mqwp "GHSA-wx4j-mvgx-mqwp")
- [vercel/next.js@ `868fad3`](https://github.com/vercel/next.js/commit/868fad38690d72088868f299fa2bef339b26838e)
- [https://github.com/vercel/next.js/releases/tag/v16.3.6](https://github.com/vercel/next.js/releases/tag/v16.3.6)

[![@KarimPwnz](https://avatars.githubusercontent.com/u/14217083?s=40&v=4)](https://github.com/KarimPwnz)[KarimPwnz](https://github.com/KarimPwnz)
published to
[vercel/next.js](https://github.com/vercel/next.js/security/advisories/GHSA-vcvr-r3jv-pc5j) 3 weeks agoSep 22, 2026

Published to the GitHub Advisory Database
last weekSep 30, 2026

Reviewed
last weekSep 30, 2026

Last updated
last weekSep 30, 2026

### Severity

Critical

9.5

# CVSS overall score

This score calculates overall vulnerability severity from 0 to 10 and is based on the Common Vulnerability Scoring System (CVSS).

/ 10

#### CVSS v4 base metrics

##### Exploitability Metrics

Attack Vector
Network

Attack Complexity
Low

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
High

Availability
High

##### Subsequent System Impact Metrics

Confidentiality
High

Integrity
High

Availability
High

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

CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H

### EPSS score

### Weaknesses

WeaknessCWE-1395

#### [Dependency on Vulnerable Third-Party Component](https://github.com/advisories?query=cwe%3A1395)

The product has a dependency on a third-party component that contains one or more known vulnerabilities.
[Learn more on MITRE.](https://cwe.mitre.org/data/definitions/1395.html)

### CVE ID

No known CVE


### GHSA ID

GHSA-vcvr-r3jv-pc5j

### Source code

[vercel/next.js](https://github.com/vercel/next.js)

### Credits

- [![@RaghavMaheshwari124](https://avatars.githubusercontent.com/u/142688382?s=40&v=4)](https://github.com/RaghavMaheshwari124)[RaghavMaheshwari124](https://github.com/RaghavMaheshwari124)Finder
- [![@rafabd1](https://avatars.githubusercontent.com/u/67149165?s=40&v=4)](https://github.com/rafabd1)[rafabd1](https://github.com/rafabd1)Finder

See something to contribute?
[Suggest improvements for this vulnerability](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j/improve).


You can’t perform that action at this time.