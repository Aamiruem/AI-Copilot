"""CYBERFORGE academy: 13 courses from computer fundamentals to professional penetration testing.

A course is an ordered list of lessons (the original 15 in knowledge.LESSONS plus the ones below), a hands-on project and
a graded quiz. Passing the quiz (80%) after completing every lesson unlocks a certificate. Exercises that attack anything
run only against your own machine or the isolated practice labs (Juice Shop, DVWA, WebGoat, Ubuntu, Kali)."""


def _l(id_, track, title, minutes, body, commands, exercise, scenario):
    return {
        "id": id_,
        "track": track,
        "title": title,
        "minutes": minutes,
        "body": body,
        "commands": commands,
        "exercise": exercise,
        "scenario": scenario,
    }


NEW_LESSONS = [
    # ---------------------------------------------------------------- 1 computer fundamentals
    _l(
        "cf-hardware",
        "Computer fundamentals",
        "How a computer works",
        12,
        "A computer runs programs on the CPU, keeps working data in RAM (fast, lost at power-off) and stores files on disk "
        "(SSD/HDD, persistent). The operating system (Windows, Linux, macOS) shares the CPU and memory between processes, "
        "controls hardware through drivers and enforces who may access what. Firmware (UEFI/BIOS) starts first and loads the "
        "boot loader, which loads the OS kernel. Security starts here: Secure Boot checks the boot chain, TPM chips protect "
        "disk-encryption keys, and firmware updates fix hardware-level flaws.",
        ["lscpu", "free -h", "lsblk", "uname -a", "systeminfo (Windows)"],
        "Run lscpu, free -h and lsblk (or systeminfo on Windows) and write down your CPU cores, RAM and disks. Which one "
        "would you upgrade first if the PC were slow, and why?",
        "A laptop is stolen. With BitLocker/LUKS disk encryption and a TPM the thief gets an unreadable disk; without it, "
        "they can boot another OS from USB and read every file.",
    ),
    _l(
        "cf-os",
        "Computer fundamentals",
        "Operating systems, files and users",
        12,
        "Everything on disk is a file in a tree of folders (C:\\ on Windows, / on Linux). Each running program is a process "
        "with an owner; the owner's permissions decide which files it can touch. Administrators (root on Linux) can do "
        "anything, so daily work should use a normal account and elevate only when needed (sudo, UAC). Services are "
        "background processes started at boot. Logs record what happened — they are the first place to look when "
        "troubleshooting or investigating.",
        ["whoami", "id", "ps aux | head", "systemctl list-units --type=service --state=running", "Get-Process (Windows)"],
        "List the running services on your machine. Pick three you don't recognise and find out what they do.",
        "A user who works as administrator opens a malicious attachment: the malware runs with full rights. The same mistake "
        "as a standard user would be contained to that user's files.",
    ),
    # ---------------------------------------------------------------- 2 networking fundamentals
    _l(
        "net-ip",
        "Networking fundamentals",
        "IP addresses, MAC addresses, ARP and subnetting",
        18,
        "A MAC address (e.g. 3c:22:fb:1a:2b:3c) identifies a network card on the local link; its first three bytes (OUI) "
        "name the manufacturer. An IPv4 address (192.168.1.23) identifies a host across networks; IPv6 (2001:db8::1) has "
        "128 bits instead of 32. ARP maps an IPv4 address to a MAC on the local network. A prefix such as /24 says how many "
        "bits are the network part: 192.168.1.0/24 has 256 addresses, 254 usable hosts (network and broadcast reserved). "
        "Each extra bit halves the block: /25 = 128 addresses, /26 = 64, /27 = 32. Private ranges: 10/8, 172.16/12, "
        "192.168/16. Phones often use randomized (locally administered) MACs for privacy.",
        ["ip -br addr", "ip neigh", "arp -a (Windows)", "ipcalc 192.168.10.37/27"],
        "Use the subnet calculator in the Command library: split 192.168.10.0/24 into four equal subnets and write the "
        "usable host range of each.",
        "You are authorised to scan 10.20.30.0/26 only. Typing /24 by mistake would also hit 192 addresses belonging to "
        "other teams — scope errors are how legal trouble starts.",
    ),
    _l(
        "net-protocols",
        "Networking fundamentals",
        "TCP, UDP, ICMP, DNS, DHCP and HTTP(S)",
        18,
        "TCP is connection-based and reliable (three-way handshake SYN, SYN-ACK, ACK) — used by HTTP, SSH, SMTP. UDP has no "
        "handshake — fast, used by DNS (53), DHCP (67/68), VoIP and games. ICMP carries ping and error messages. DHCP hands "
        "out an IP, gateway and DNS server when a device joins. DNS turns names into addresses (A, AAAA), names mail "
        "servers (MX) and carries text records (TXT for SPF/DMARC). HTTP is plain text; HTTPS wraps it in TLS so it is "
        "encrypted and the server is authenticated by its certificate. Ports identify the service: 22 SSH, 53 DNS, 80/443 "
        "web, 445 SMB, 3389 RDP.",
        ["dig example.com A +short", "dig example.com MX", "curl -sI https://example.com", "ss -tulpn", "nc -vz 127.0.0.1 22"],
        "Run dig for A, MX and TXT records of a domain you own (or example.com) and explain each answer. Then list the "
        "listening ports on your machine with ss -tulpn and name the protocol behind each.",
        "A café Wi-Fi hands out a malicious DNS server through DHCP. Every site you visit by name can be redirected — HTTPS "
        "certificate warnings are your last line of defence, so never click through them.",
    ),
    # ---------------------------------------------------------------- 3 advanced networking
    _l(
        "net-routing",
        "Advanced networking",
        "Routing, switching, VLANs, NAT and PAT",
        18,
        "Switches forward frames inside a network using MAC tables; routers forward packets between networks using routing "
        "tables (the default route 0.0.0.0/0 goes to the gateway). VLANs split one physical switch into separate broadcast "
        "domains — e.g. staff, guests and cameras — so a compromised camera cannot reach the payroll server directly. NAT "
        "rewrites private addresses to a public one at the router; PAT (NAT overload) shares one public IP among many "
        "devices by tracking source ports. Segmentation (VLANs + firewall rules between them) is one of the most effective "
        "defences against lateral movement.",
        ["ip route", "traceroute 1.1.1.1", "ip -d link show", "netstat -rn (macOS)"],
        "Draw your home or lab network: devices, switch/router, gateway, public IP. Mark which devices should be on a "
        "separate VLAN (IoT, guests) and why.",
        "Ransomware enters through an infected laptop on a flat network and reaches every server. In a segmented network the "
        "firewall between the user VLAN and the server VLAN only allows the needed ports, and the spread stops.",
    ),
    _l(
        "net-security",
        "Advanced networking",
        "Firewalls, VPNs and proxies",
        15,
        "A firewall allows or blocks traffic by rules (source, destination, port, state). Stateful firewalls remember "
        "connections so replies are allowed automatically. Default deny + explicit allow is the safe baseline. A VPN "
        "creates an encrypted tunnel (WireGuard, IPsec, OpenVPN) so traffic over untrusted networks stays private, and "
        "site-to-site VPNs join offices. A forward proxy sits between users and the internet (filtering, logging); a reverse "
        "proxy (Nginx) sits in front of servers (TLS termination, load balancing, WAF). Zero-trust architectures verify every "
        "request instead of trusting the internal network.",
        ["sudo ufw status verbose", "sudo nft list ruleset", "wg show", "netsh advfirewall show allprofiles"],
        "Write a firewall policy for a web server: which ports from where (443 from anywhere, 22 only from the admin VPN), "
        "then express it as ufw commands.",
        "An exposed RDP port (3389) on a small business server is found by internet-wide scanners within hours. Moving it "
        "behind a VPN removes it from the internet entirely.",
    ),
    _l(
        "net-troubleshoot",
        "Advanced networking",
        "Troubleshooting, packet analysis and wireless",
        20,
        "Troubleshoot bottom-up: link (cable/Wi-Fi up?), IP (address and gateway?), reachability (ping gateway, ping 1.1.1.1), "
        "DNS (does the name resolve?), service (does the port answer?), application. tcpdump and Wireshark show the real "
        "packets: a SYN without SYN-ACK means filtered or down; repeated retransmissions mean loss. Wireless: 2.4 GHz has "
        "range, 5/6 GHz has speed; WPA3 replaces WPA2 and protects against offline password guessing; WPS should be "
        "disabled. Wireless security auditing (deauth tests, handshake capture) is only legal on networks you own, in a lab.",
        ["ping -c 3 192.168.1.1", "dig example.com", "mtr -r -c 10 example.com", "sudo tcpdump -i any -n port 53", "nmcli dev wifi list"],
        "Capture your own DNS traffic with tcpdump while opening a website, then find the query and response in the "
        "capture. Explain the timing between them.",
        "Users say 'the internet is down'. ping 1.1.1.1 works but names don't resolve: the fault is DNS, not the link — "
        "the bottom-up method finds it in two minutes instead of rebooting the router.",
    ),
    # ---------------------------------------------------------------- 4 linux fundamentals
    _l(
        "lx-basics",
        "Linux fundamentals",
        "The shell, navigation and files",
        15,
        "The terminal runs a shell (bash/zsh) that reads commands. Paths start at / (absolute) or from where you are "
        "(relative); ~ is your home and .. the parent folder. Core commands: pwd, ls -la, cd, mkdir -p, touch, cp -a, mv, "
        "rm -i. There is no recycle bin — rm is permanent. Tab completes names, the up arrow recalls history, Ctrl+C stops a "
        "command, man <cmd> and <cmd> --help explain options.",
        ["pwd", "ls -lah", "cd /var/log && cd -", "mkdir -p ~/lab/notes", "cp -a file backup/", "rm -i old.txt"],
        "In the Terminal (or a lab container) create ~/lab/{notes,scripts}, copy /etc/hostname into notes, rename it and "
        "delete it with rm -i. Use only Tab completion to type paths.",
        "A script runs `rm -rf $DIR/` with DIR empty and wipes the whole system. Quoting and ${DIR:?} guards prevent it.",
    ),
    _l(
        "lx-text",
        "Linux fundamentals",
        "Reading and searching text: cat, less, grep, find, awk, sed",
        18,
        "Linux keeps configuration and logs as text, so text tools are your microscope. less pages through files, head/tail "
        "show the start/end (tail -F follows logs live), grep finds lines, find locates files by name/size/time/permission, "
        "awk extracts columns, sed rewrites text. Pipes (|) chain tools: grep 'Failed password' auth.log | awk … | sort | "
        "uniq -c | sort -rn turns a raw log into a top-10 attacker list.",
        [
            "tail -F /var/log/auth.log",
            "grep -rn 'password' /etc 2>/dev/null",
            "find / -mtime -1 -type f 2>/dev/null | head",
            "awk -F: '$3 >= 1000 {print $1}' /etc/passwd",
            "sed -n '1,20p' /etc/ssh/sshd_config",
        ],
        "From /var/log/auth.log (or the sample log in the Terminal) produce a ranked list of source IPs with failed SSH "
        "logins using one pipeline.",
        "An attacker's web shell was uploaded yesterday. `find /var/www -newer /var/www/index.php -type f` lists every file "
        "changed since — the shell is in the list.",
    ),
    _l(
        "lx-perms",
        "Linux fundamentals",
        "Users, groups and permissions",
        15,
        "Every file has an owner, a group and permission bits for owner/group/others: r=4, w=2, x=1 (chmod 640 = rw-r-----). "
        "Directories need x to be entered. Special bits: SUID runs a program as its owner (dangerous if the owner is root), "
        "SGID keeps a folder's group, sticky (/tmp) stops users deleting others' files. Users live in /etc/passwd, password "
        "hashes in /etc/shadow (root-only), groups in /etc/group. sudo grants admin rights per command and logs every use.",
        [
            "id",
            "ls -l /etc/shadow",
            "chmod 600 ~/.ssh/id_ed25519",
            "sudo chown -R deploy:www-data /srv/app",
            "find / -perm -4000 -type f 2>/dev/null",
            "sudo -l",
        ],
        "Create a shared folder for a 'devs' group where members can create files but others cannot read them (hint: "
        "chgrp + chmod 2770). Verify with a second user.",
        "A backup script is world-writable and run by root's cron job. Any user can edit it and become root — a classic "
        "privilege-escalation finding caught by checking permissions.",
    ),
    # ---------------------------------------------------------------- 5 advanced linux
    _l(
        "lx-admin",
        "Advanced Linux",
        "Services, logs, packages and scheduling",
        18,
        "systemd manages services: systemctl status/start/stop/enable, and journalctl -u <unit> shows a service's logs "
        "(-f to follow, --since today). Packages come from signed repositories: apt update && apt upgrade (Debian/Ubuntu/"
        "Kali), dnf on Fedora/RHEL; dpkg -V verifies installed files. Cron runs scheduled jobs (crontab -e; min hour dom "
        "mon dow). Disk: df -h, du -sh, lsblk, mount. Monitoring basics: uptime (load), free -h, top/htop, ss -tulpn.",
        [
            "systemctl status ssh",
            "journalctl -u ssh --since today",
            "sudo apt update && apt list --upgradable",
            "crontab -l; ls /etc/cron.*",
            "df -h; du -sh /var/log/*",
        ],
        "Install nginx in the Ubuntu lab container, enable it, read its logs with journalctl, then schedule a nightly "
        "log-size report with cron.",
        "A server's disk fills up because a debug log grew to 40 GB; logging stops and the attack that night leaves no "
        "trace. Log rotation (logrotate) and disk alerts prevent both.",
    ),
    _l(
        "lx-bash",
        "Advanced Linux",
        "Bash scripting and automation",
        20,
        "A script starts with #!/usr/bin/env bash and `set -euo pipefail` (stop on errors, undefined variables and failed "
        'pipes). Variables: NAME=value, use "$NAME" (always quoted). Conditions: if [[ -f file ]]; then …; fi. Loops: '
        "for host in $(cat hosts.txt); do …; done. Functions, exit codes ($?), arguments ($1, $@) and here-docs make "
        "reusable tools. Environment variables (export) pass settings to child processes; secrets belong in protected files, "
        "not in scripts or history.",
        ["bash -n script.sh", "shellcheck script.sh", "chmod 750 script.sh", 'export PATH="$HOME/bin:$PATH"'],
        "Write a script that takes a folder, lists files bigger than 100 MB and changed in the last 7 days, and writes a "
        "dated report. Run shellcheck on it and fix every warning.",
        "A deployment script built commands from user input without quoting; a filename containing '; rm -rf ~' deleted a "
        "home folder. Quoting and input validation matter in shell as much as in web apps.",
    ),
    _l(
        "lx-hardening",
        "Advanced Linux",
        "SSH configuration and system hardening",
        18,
        "Harden SSH in /etc/ssh/sshd_config: PermitRootLogin no, PasswordAuthentication no (keys only), AllowUsers for named "
        "accounts, and test with sshd -t before reloading. Then: default-deny firewall (ufw), automatic security updates "
        "(unattended-upgrades), fail2ban for brute force, remove unused services and packages, mount /tmp noexec, enable "
        "auditd, and run lynis for a scored audit. Kernel basics: the kernel controls hardware, memory and processes; sysctl "
        "settings (e.g. net.ipv4.tcp_syncookies=1) tune its network security.",
        [
            "sudo sshd -t",
            "sudo ufw default deny incoming",
            "sudo lynis audit system",
            "sysctl net.ipv4.tcp_syncookies",
            "sudo fail2ban-client status sshd",
        ],
        "Harden the Ubuntu lab: keys-only SSH, ufw allowing only 22, fail2ban on, then run lynis before and after and "
        "compare the hardening index.",
        "Internet-facing SSH with password login receives thousands of guesses per day. Keys-only login makes all of them useless.",
    ),
    # ---------------------------------------------------------------- 6 python
    _l(
        "py-sec",
        "Python for cybersecurity",
        "Python security scripting",
        20,
        "Python is the security engineer's glue: socket for raw connections, ipaddress for scope maths, requests/httpx for "
        "HTTP, hashlib for integrity, re and csv for log parsing, subprocess (with a list, never shell=True) to call tools, "
        "argparse for clean CLIs and logging for audit trails. Write tools that refuse to run outside an allowlist of "
        "targets, set timeouts on every network call, rate-limit, and never hard-code secrets (use environment variables "
        "or a secrets manager).",
        [
            "python3 -m venv .venv",
            "pip install httpx",
            "python3 -c \"import ipaddress; print(list(ipaddress.ip_network('10.0.0.0/30')))\"",
            "bandit -r .",
            "pip-audit",
        ],
        "Write a script that reads a CIDR from the command line, refuses anything outside 127.0.0.0/8 and your lab network, "
        "and checks whether TCP port 22 answers on each host with a 1-second timeout.",
        "A 'quick' scanner without a scope check is pointed at the wrong range during an engagement. A three-line "
        "allowlist check would have stopped it before the first packet.",
    ),
    # ---------------------------------------------------------------- 7 ethical hacking
    _l(
        "eh-method",
        "Ethical hacking",
        "Penetration-testing methodology and frameworks",
        15,
        "Professional tests follow a method: pre-engagement (scope, rules of engagement, written authorisation), "
        "reconnaissance, enumeration, vulnerability analysis, exploitation (only where allowed, often in a lab copy), "
        "post-exploitation impact analysis, reporting, remediation and retest. Frameworks: PTES and OSSTMM for process, "
        "OWASP WSTG for web apps, MITRE ATT&CK to describe attacker techniques (e.g. T1110 brute force), CVE IDs for known "
        "vulnerabilities, CWE for weakness types (CWE-89 SQL injection) and CVSS for severity scoring.",
        ["See the HACK menu: every assessment needs an approved target", "nmap -sV -T3 <authorised host>"],
        "Write a one-page rules-of-engagement for testing your own home router: scope, allowed tests, time window, "
        "stop conditions and who to call if something breaks.",
        "A tester finds a critical flaw on day one but keeps going and crashes production. Rules of engagement define "
        "stop-and-report conditions for exactly this moment.",
    ),
    _l(
        "eh-recon",
        "Ethical hacking",
        "Reconnaissance and enumeration",
        18,
        "Passive recon gathers public information without touching the target: WHOIS, DNS records, certificate "
        "transparency logs (crt.sh) for subdomains, public code repositories and job ads that reveal technology. Active "
        "recon touches the target (authorised only): host discovery, port scanning, service and version detection, banner "
        "grabbing, web technology fingerprinting (whatweb) and directory discovery in labs (gobuster). Enumeration digs "
        "into each service: SMB shares, SNMP, LDAP, HTTP endpoints and API documentation.",
        [
            "whois example.com",
            "dig example.com ANY",
            "curl -s 'https://crt.sh/?q=example.com&output=json'",
            "nmap -sV -p- --min-rate 500 <lab host>",
            "whatweb -a 1 http://127.0.0.1:3000",
        ],
        "Start the Juice Shop lab and enumerate it: open ports, technologies (whatweb), and hidden paths (gobuster with a "
        "small wordlist). Record each finding with evidence.",
        "Certificate-transparency logs reveal a forgotten 'dev.' subdomain running an old admin panel — a real and common "
        "entry point found without sending a single packet to the company.",
    ),
    # ---------------------------------------------------------------- 8 web security
    _l(
        "web-inject",
        "Web application security",
        "Injection, XSS, CSRF, SSRF and file uploads (lab)",
        25,
        "SQL injection: user input changes a query (' OR 1=1--). Fix: parameterised queries / ORM, least-privilege DB "
        "accounts (CWE-89). Cross-site scripting: input rendered as HTML runs script in victims' browsers. Fix: output "
        "encoding, a strict Content-Security-Policy, HttpOnly cookies (CWE-79). CSRF: a foreign site makes the victim's "
        "browser submit a request. Fix: SameSite cookies + anti-CSRF tokens (CWE-352). SSRF: the server fetches a URL you "
        "control and reaches internal services such as cloud metadata. Fix: allowlist destinations, block private ranges "
        "(CWE-918). File uploads: check type by content, rename, store outside the web root, never execute (CWE-434). "
        "Practise these only in DVWA, Juice Shop or WebGoat.",
        [
            "docker run -d -p 127.0.0.1:8081:80 vulnerables/web-dvwa (or start it from Labs)",
            "curl -s 'http://127.0.0.1:8081/vulnerabilities/sqli/?id=1'",
        ],
        "In DVWA (low security) demonstrate SQL injection and reflected XSS, then switch to 'impossible' and read the "
        "source to see exactly which fix stopped each attack.",
        "An image-resize feature accepts any URL; an attacker requests http://169.254.169.254/ and receives cloud "
        "credentials. SSRF is why cloud providers introduced IMDSv2.",
    ),
    _l(
        "web-api",
        "Web application security",
        "API security, JWT and sessions",
        18,
        "OWASP API Security Top 10: broken object-level authorisation (changing /orders/101 to /orders/102 shows someone "
        "else's order) is #1. Also: broken authentication, excessive data exposure, missing rate limits, mass assignment. "
        "JWTs are signed, not encrypted — never store secrets in them; reject alg=none, pin the algorithm, use short expiry "
        "and rotate keys. Sessions: random IDs, regenerated at login, HttpOnly + Secure + SameSite cookies, server-side "
        "logout. Test every endpoint with two users to catch authorisation flaws.",
        ["curl -s -H 'Authorization: Bearer <token>' http://127.0.0.1:3000/api/Users", "echo <jwt> | cut -d. -f2 | base64 -d"],
        "In Juice Shop, log in as two different users and try to read the other user's basket by changing the ID. Write "
        "the finding and the server-side fix.",
        "A mobile app hides the 'admin' field in its UI, but the API accepts it in a PATCH request — mass assignment turns "
        "any user into an admin.",
    ),
    # ---------------------------------------------------------------- 9 network pentest
    _l(
        "np-scan",
        "Network penetration testing",
        "Scanning strategy with Nmap",
        18,
        "Start with host discovery on the authorised range (nmap -sn), then a full TCP port scan on live hosts (-p-), then "
        "service/version detection (-sV) and safe default scripts (-sC) on open ports, and only targeted UDP scans (-sU "
        "--top-ports 50) because UDP is slow. Save everything (-oA) for the report. Timing: -T3 is polite; -T4 for labs; "
        "never -T5 on production. Interpret results carefully: 'filtered' means a firewall drops probes; versions from "
        "banners can be wrong.",
        [
            "nmap -sn 192.168.56.0/24",
            "nmap -p- --min-rate 500 -T4 -oA full 192.168.56.10",
            "nmap -sV -sC -p 22,80,443 -oA svc 192.168.56.10",
            "nmap -sU --top-ports 50 192.168.56.10",
        ],
        "Scan the Ubuntu or Kali lab container network: discover hosts, enumerate open ports and versions, and write a "
        "table of service, version and possible risk.",
        "A scan of an authorised range shows SMB (445) open on a public IP. That single line becomes the most important "
        "finding of the report.",
    ),
    _l(
        "np-services",
        "Network penetration testing",
        "Service enumeration, misconfiguration and Active Directory auditing",
        20,
        "For each open service ask: is it needed, is it patched, is it configured safely? SSH (password login, old "
        "algorithms), SMB (null sessions, SMBv1, signing off), FTP (anonymous login), SNMP (public community string), "
        "databases exposed to the network, RDP without NLA. In Active Directory audits look for stale admin accounts, "
        "Kerberoastable service accounts with weak passwords, unconstrained delegation and excessive group memberships — "
        "using read-only tools like PingCastle or BloodHound's collector with written permission. Privilege-escalation "
        "concepts (SUID abuse, weak service permissions) are practised only in isolated labs.",
        [
            "nmap --script smb-protocols,smb2-security-mode -p445 <lab host>",
            "nmap --script ssh2-enum-algos -p22 <lab host>",
            "snmpwalk -v2c -c public <lab host>",
            "ssh-audit <lab host>",
        ],
        "Audit the SSH service of the Ubuntu lab with ssh-audit and nmap's ssh2-enum-algos; harden sshd_config until no "
        "weak algorithms remain, then retest.",
        "An audit finds a service account in Domain Admins with a password unchanged since 2017 — a single cracked ticket "
        "would mean full domain compromise. The fix is a managed service account and removing the admin rights.",
    ),
    _l(
        "np-wireless",
        "Network penetration testing",
        "Wireless security auditing (lab only)",
        15,
        "Wireless audits check encryption (WPA3 or WPA2-AES; never WEP/TKIP), password strength, WPS disabled, rogue access "
        "points, guest isolation and management-frame protection (802.11w). Tools like the aircrack-ng suite need a "
        "monitor-mode adapter and may only be used on networks you own or have written permission to test; deauthentication "
        "tests disrupt users and are illegal elsewhere. Enterprise Wi-Fi (WPA2/3-Enterprise with 802.1X) gives each user "
        "their own credentials and certificate validation.",
        ["nmcli dev wifi list", "iw dev", "sudo airmon-ng (own lab adapter only)"],
        "Review your own router: encryption mode, WPS state, guest network isolation, admin password and firmware version. "
        "Write the fixes you would apply.",
        "A shop's WPA2 password is 'shop12345'. Anyone who captures one handshake cracks it offline in seconds — a long "
        "random passphrase or WPA3-SAE stops that.",
    ),
    # ---------------------------------------------------------------- 10 cloud
    _l(
        "cl-cloud",
        "Cloud security",
        "Cloud security fundamentals",
        18,
        "Shared responsibility: the provider secures the physical cloud; you secure identities, data, configuration and "
        "code. Most cloud breaches are misconfigurations: public storage buckets, over-privileged IAM roles, long-lived "
        "access keys, open security groups (0.0.0.0/0 on SSH), disabled logging. Defences: least-privilege IAM and MFA, "
        "short-lived credentials (roles, SSO), encryption by default, CloudTrail/Activity logs to a protected account, "
        "infrastructure as code scanned before deploy (checkov), and continuous posture checks (prowler).",
        ["aws sts get-caller-identity", "prowler aws --severity critical high", "checkov -d infra/", "az account show"],
        "Scan a Terraform folder with checkov, pick the three highest findings and fix them in code.",
        "A developer commits an access key to a public repository; bots find it within minutes and start crypto-mining "
        "instances. Secret scanning in CI and short-lived credentials remove the risk.",
    ),
    _l(
        "cl-containers",
        "Cloud security",
        "Docker and Kubernetes security",
        18,
        "Containers share the host kernel, so isolation depends on configuration. Docker: small trusted base images, scan "
        "with trivy, run as non-root (USER), drop capabilities (--cap-drop ALL), read-only filesystem, no --privileged, "
        "never mount the Docker socket into a container. Kubernetes: RBAC with least privilege (kubectl auth can-i --list), "
        "Pod Security Admission 'restricted', NetworkPolicies to limit pod traffic, secrets from a manager rather than plain "
        "env vars, and audit logging.",
        [
            "trivy image nginx:latest",
            "docker run --rm --read-only --cap-drop ALL --user 1000 alpine id",
            "kubectl auth can-i --list",
            "docker inspect --format '{{.HostConfig.Privileged}}' <container>",
        ],
        "Scan two images with trivy, compare the CVE counts of a full and a slim/alpine variant, and harden a Dockerfile "
        "to run as a non-root user.",
        "A container with the Docker socket mounted is compromised through a web bug; the attacker starts a privileged "
        "container and owns the host. Removing that one mount would have contained the breach.",
    ),
    # ---------------------------------------------------------------- 11 forensics
    _l(
        "df-forensics",
        "Digital forensics",
        "Evidence, disk and memory forensics",
        20,
        "Forensics must be repeatable and defensible: preserve first (isolate, don't power off blindly), capture volatile "
        "data in order (memory, network connections, processes) before disks, hash every image (sha256) and keep a chain "
        "of custody. Work on copies mounted read-only. Disk: The Sleuth Kit/Autopsy for file systems, deleted files and "
        "timelines. Memory: Volatility 3 (windows.pslist, windows.netscan, windows.malfind) reveals processes, connections "
        "and injected code that never touched the disk.",
        [
            "sha256sum disk.img > disk.img.sha256",
            "sudo mount -o ro,loop,noexec disk.img /mnt/case",
            "fls -r -m / disk.img > bodyfile",
            "vol -f mem.raw windows.pslist",
        ],
        "Use the forensics sample in the Lab: hash it, list files with fls, build a timeline and identify the earliest suspicious file.",
        "An admin reboots a compromised server 'to clean it'. The malware lived only in memory — the evidence is gone. "
        "Memory capture first is the rule.",
    ),
    _l(
        "df-logs",
        "Digital forensics",
        "Log analysis and timelines",
        18,
        "Logs answer who, what, when, from where. Linux: /var/log/auth.log, journalctl, web server access logs. Windows: "
        "Security log events 4624 (logon), 4625 (failed logon), 4688 (process creation), 4720 (user created), 7045 (service "
        "installed). Normalise times to UTC, correlate across sources, and build a timeline. Look for spikes, rare values "
        "(a user logging in from a new country), and gaps (logs cleared: event 1102).",
        [
            "grep 'Accepted' /var/log/auth.log | awk '{print $1,$2,$3,$9,$11}'",
            "awk '{print $1}' access.log | sort | uniq -c | sort -rn | head",
            "Get-WinEvent -FilterHashtable @{LogName='Security';Id=4625} -MaxEvents 20",
        ],
        "Paste a web access log into the AI assistant or analyse it with awk: find the top IPs, the 404 spikes and any "
        "requests containing ../ or SQL keywords.",
        "Event 1102 (audit log cleared) at 03:12, followed by a new service (7045) — two log lines that tell an "
        "investigator exactly when the attacker covered tracks and how they persisted.",
    ),
    # ---------------------------------------------------------------- 12 SOC
    _l(
        "soc-siem",
        "SOC analyst",
        "SIEM, alert triage and SOC operations",
        18,
        "A SIEM (Wazuh, Splunk, Elastic, Sentinel) collects logs, normalises them and runs detection rules. Analysts triage "
        "alerts: validate (true or false positive?), scope (which hosts/users?), prioritise by impact, then escalate into an "
        "incident with evidence. Good detections map to MITRE ATT&CK techniques and are tuned to cut noise. Tier 1 triages, "
        "tier 2 investigates, tier 3 hunts and engineers detections. Metrics: mean time to detect and to respond. Threat "
        "intelligence (IOCs, CISA KEV) feeds detections and patch priorities.",
        [
            "Open Cyber Command → SOC and Alerts",
            "Incidents: 5-stage lifecycle with evidence",
            "Vulnerabilities: CISA KEV for known-exploited CVEs",
        ],
        "Take three alerts from the Alerts wall, classify each as true/false positive with a reason, and open an incident "
        "for the most serious one with evidence and next steps.",
        "500 'failed login' alerts a day are ignored until one is followed by a success from the same IP. A correlation rule "
        "(many failures then a success) turns noise into one high-quality alert.",
    ),
    # ---------------------------------------------------------------- 13 professional pentest
    _l(
        "pp-report",
        "Professional penetration testing",
        "Reporting, CVSS, remediation and retesting",
        18,
        "The report is the product. Structure: executive summary (business risk in plain words), scope and method, findings "
        "ordered by risk, and appendices. Each finding: title, affected assets, CVSS v3.1/v4 score and vector, CWE, "
        "evidence (requests, screenshots, timestamps), impact, likelihood, step-by-step reproduction, and a concrete fix "
        "with references (OWASP, vendor advisory). After fixes, retest and mark each finding fixed, partially fixed or open. "
        "Never include real customer data or credentials in reports.",
        ["Reports page: export findings as CSV/JSON or print to PDF", "CVSS calculator: first.org/cvss/calculator/3.1"],
        "Write a full finding for an issue you found in a lab (e.g. missing HSTS or SQL injection in DVWA): CVSS vector, "
        "CWE, evidence, impact and remediation. Then retest after fixing.",
        "Two testers find the same SQL injection. One writes 'SQLi found'; the other shows the request, the data exposed, "
        "the CVSS 9.8 vector and the parameterised-query fix — only the second report gets the bug fixed this week.",
    ),
]

LEVELS = ["beginner", "intermediate", "advanced"]


def _q(q, options, answer, why):
    return {"q": q, "options": options, "answer": answer, "why": why}


COURSES = [
    {
        "id": "computer-fundamentals",
        "n": 1,
        "title": "Computer fundamentals",
        "level": "beginner",
        "summary": "Hardware, operating systems, files, processes, users and why they matter for security.",
        "lessons": ["cf-hardware", "cf-os", "legal"],
        "project": "Document your own PC: hardware, OS version, users, running services and three security settings "
        "(disk encryption, firewall, updates) with evidence.",
        "quiz": [
            _q(
                "Which component loses its contents when the power goes off?",
                ["SSD", "RAM", "HDD", "UEFI firmware"],
                1,
                "RAM is volatile working memory; disks and firmware keep their data.",
            ),
            _q(
                "What does a TPM chip typically protect?",
                ["Browser cookies", "Disk-encryption keys", "Wi-Fi passwords", "Email"],
                1,
                "The TPM seals keys such as BitLocker's so the disk can only be unlocked on that machine's verified boot.",
            ),
            _q(
                "Why should daily work use a standard (non-admin) account?",
                ["It is faster", "Malware then runs with limited rights", "Admins cannot browse the web", "It saves disk space"],
                1,
                "Least privilege contains the damage of a mistake.",
            ),
            _q(
                "Where do you look first to learn what happened on a system?",
                ["The wallpaper", "Logs", "The recycle bin", "RAM size"],
                1,
                "Logs record events with times — the first source for troubleshooting and investigations.",
            ),
            _q(
                "Testing a system without the owner's permission is…",
                ["Fine if you only scan", "Fine for learning", "Illegal in most countries", "Allowed on weekends"],
                2,
                "Unauthorised access laws cover scanning and probing too.",
            ),
        ],
    },
    {
        "id": "networking-fundamentals",
        "n": 2,
        "title": "Networking fundamentals",
        "level": "beginner",
        "summary": "OSI and TCP/IP, IPv4/IPv6, MAC and ARP, subnetting, TCP/UDP/ICMP, DNS, DHCP, HTTP(S) and ports.",
        "lessons": ["networking", "net-ip", "net-protocols"],
        "project": "Map your home network: every device with IP, MAC vendor, open ports (on your own devices only) and a "
        "subnet plan that separates IoT devices.",
        "quiz": [
            _q(
                "How many usable host addresses does a /27 provide?",
                ["32", "30", "62", "14"],
                1,
                "/27 = 32 addresses minus network and broadcast = 30 usable.",
            ),
            _q(
                "Which protocol maps an IPv4 address to a MAC address on the LAN?",
                ["DNS", "DHCP", "ARP", "ICMP"],
                2,
                "ARP resolves IPv4 → MAC on the local link.",
            ),
            _q("DNS normally uses which port?", ["22", "53", "80", "443"], 1, "DNS is port 53 (UDP, and TCP for large answers)."),
            _q(
                "What does the TCP three-way handshake consist of?",
                ["SYN, SYN-ACK, ACK", "SYN, ACK, FIN", "HELLO, KEY, DONE", "PING, PONG, ACK"],
                0,
                "SYN → SYN-ACK → ACK opens a TCP connection.",
            ),
            _q(
                "Which of these is a private IPv4 range?",
                ["8.8.8.0/24", "172.16.0.0/12", "1.1.1.0/24", "100.200.0.0/16"],
                1,
                "Private ranges are 10/8, 172.16/12 and 192.168/16.",
            ),
        ],
    },
    {
        "id": "advanced-networking",
        "n": 3,
        "title": "Advanced networking",
        "level": "intermediate",
        "summary": "Routing, switching, VLANs, NAT/PAT, firewalls, VPNs, proxies, troubleshooting, packet analysis and wireless.",
        "lessons": ["net-routing", "net-security", "net-troubleshoot"],
        "project": "Design a segmented small-office network (users, servers, guests, cameras) with VLANs, firewall rules "
        "between them and a VPN for remote admins. Include a diagram.",
        "quiz": [
            _q(
                "What is the main security benefit of VLAN segmentation?",
                ["Faster Wi-Fi", "Limits lateral movement between groups", "Encrypts traffic", "Removes the need for passwords"],
                1,
                "Separate segments + firewall rules stop easy spread.",
            ),
            _q(
                "PAT (NAT overload) lets many devices share one public IP by tracking…",
                ["MAC addresses", "Source ports", "Usernames", "DNS names"],
                1,
                "PAT distinguishes connections by translated source port.",
            ),
            _q(
                "A safe firewall baseline is…",
                ["Allow all, deny known bad", "Default deny, allow what is needed", "Only block port 80", "No firewall behind NAT"],
                1,
                "Default deny with explicit allows.",
            ),
            _q(
                "ping 1.1.1.1 works but websites by name fail. Most likely cause?",
                ["Broken cable", "DNS", "CPU overload", "Wrong MAC"],
                1,
                "IP connectivity works; name resolution does not.",
            ),
            _q(
                "Which Wi-Fi security mode resists offline password guessing best?",
                ["WEP", "WPA-TKIP", "WPA2-PSK", "WPA3-SAE"],
                3,
                "WPA3's SAE handshake prevents offline dictionary attacks on captured handshakes.",
            ),
        ],
    },
    {
        "id": "linux-fundamentals",
        "n": 4,
        "title": "Linux fundamentals",
        "level": "beginner",
        "summary": "Shell navigation, files, text tools (grep, find, awk, sed), users, groups and permissions.",
        "lessons": ["lx-basics", "lx-text", "lx-perms"],
        "project": "Build a log-analysis one-liner toolkit: top failed-login IPs, newest files in a folder, world-writable "
        "files and SUID binaries — each with an explanation.",
        "quiz": [
            _q(
                "What does chmod 640 give the group?",
                ["read+write", "read only", "nothing", "execute"],
                1,
                "6 = rw for owner, 4 = r for group, 0 = none for others.",
            ),
            _q(
                "Which command follows a log file even across rotation?",
                ["tail -f", "tail -F", "less -R", "cat -n"],
                1,
                "-F reopens the file when it is rotated.",
            ),
            _q(
                "Why is a SUID-root binary a security concern?",
                ["It is slow", "It runs with root's rights", "It cannot be deleted", "It hides files"],
                1,
                "A flaw in it gives the caller root privileges.",
            ),
            _q(
                "Where are Linux password hashes stored?",
                ["/etc/passwd", "/etc/shadow", "/home/.passwords", "/var/log/auth.log"],
                1,
                "/etc/shadow, readable only by root.",
            ),
            _q(
                "Safest way to delete a folder held in a variable?",
                ["rm -rf $DIR", 'rm -rf "${DIR:?}"', "rm $DIR/*", "del DIR"],
                1,
                "Quoting plus ${DIR:?} aborts if the variable is empty.",
            ),
        ],
    },
    {
        "id": "advanced-linux",
        "n": 5,
        "title": "Advanced Linux",
        "level": "intermediate",
        "summary": "systemd services, journalctl, packages, cron, bash scripting, SSH configuration, kernel basics and hardening.",
        "lessons": ["linux", "lx-admin", "lx-bash", "lx-hardening"],
        "project": "Harden the Ubuntu lab end to end (SSH keys only, firewall, fail2ban, updates, auditd) and show the "
        "lynis hardening index before and after.",
        "quiz": [
            _q(
                "Which command shows a service's logs?",
                ["systemctl logs ssh", "journalctl -u ssh", "cat /proc/ssh", "dmesg ssh"],
                1,
                "journalctl -u <unit> filters the journal by unit.",
            ),
            _q(
                "What does `set -euo pipefail` do in a bash script?",
                ["Speeds it up", "Stops on errors, unset variables and failed pipes", "Enables colours", "Runs it as root"],
                1,
                "It makes scripts fail safely instead of continuing after errors.",
            ),
            _q(
                "Which sshd_config change blocks password guessing entirely?",
                ["Port 2222", "PasswordAuthentication no", "PermitEmptyPasswords no", "UseDNS no"],
                1,
                "Keys-only login makes password guesses useless.",
            ),
            _q(
                "Before reloading sshd after an edit you should run…",
                ["sshd -t", "ssh -v", "systemctl mask ssh", "rm known_hosts"],
                0,
                "sshd -t validates the configuration so you don't lock yourself out.",
            ),
            _q(
                "Unknown cron entries are often a sign of…",
                ["Disk failure", "Persistence by an attacker", "A slow CPU", "DNS issues"],
                1,
                "Scheduled tasks are a classic persistence technique (MITRE T1053).",
            ),
        ],
    },
    {
        "id": "python-security",
        "n": 6,
        "title": "Python for cybersecurity",
        "level": "intermediate",
        "summary": "Sockets, HTTP, hashing, log parsing and safe automation with scope checks, timeouts and no shell injection.",
        "lessons": ["python", "py-sec"],
        "project": "Build a scope-checked port checker and log parser CLI with argparse, logging, timeouts and tests; run "
        "bandit and pip-audit clean.",
        "quiz": [
            _q(
                "Safest way to run an external tool from Python?",
                ["os.system(cmd)", "subprocess.run([...]) with a list", "subprocess.run(cmd, shell=True)", "eval(cmd)"],
                1,
                "A list of arguments avoids shell injection.",
            ),
            _q(
                "Which module validates whether an IP is inside a CIDR?",
                ["socket", "ipaddress", "hashlib", "re"],
                1,
                "ipaddress.ip_address(x) in ipaddress.ip_network(cidr).",
            ),
            _q(
                "How should passwords be stored?",
                ["sha256", "md5", "bcrypt/argon2", "base64"],
                2,
                "Slow, salted password hashes resist cracking.",
            ),
            _q(
                "Every network call in a security tool should have…",
                ["A timeout", "Colour output", "A GUI", "Root rights"],
                0,
                "Timeouts stop tools hanging and hammering targets.",
            ),
            _q(
                "Where should API keys live?",
                ["In the script", "In git history", "In environment variables or a secrets manager", "In comments"],
                2,
                "Never hard-code secrets.",
            ),
        ],
    },
    {
        "id": "ethical-hacking",
        "n": 7,
        "title": "Ethical hacking",
        "level": "intermediate",
        "summary": "Authorisation and rules of engagement, methodology (PTES, OWASP, MITRE ATT&CK, CVE/CWE/CVSS), reconnaissance "
        "and enumeration.",
        "lessons": ["legal", "eh-method", "eh-recon"],
        "project": "Run a full authorised assessment of the Juice Shop lab from the HACK menu: recon, enumeration, findings "
        "and a short report.",
        "quiz": [
            _q(
                "What must exist before any active test?",
                ["A fast PC", "Written authorisation and scope", "A VPN", "Kali Linux"],
                1,
                "Permission and scope come first.",
            ),
            _q(
                "Certificate-transparency logs are useful for…",
                ["Cracking passwords", "Finding subdomains passively", "DDoS testing", "Wi-Fi attacks"],
                1,
                "They list every publicly issued certificate name.",
            ),
            _q("CWE-89 is…", ["XSS", "SQL injection", "CSRF", "SSRF"], 1, "CWE-89: Improper neutralisation in SQL commands."),
            _q(
                "MITRE ATT&CK describes…",
                ["Attacker tactics and techniques", "Firewall vendors", "Programming languages", "Password policies"],
                0,
                "It is a knowledge base of adversary behaviour.",
            ),
            _q(
                "Which is passive reconnaissance?",
                ["Port scanning", "WHOIS lookup", "Directory brute force", "Banner grabbing"],
                1,
                "WHOIS queries public registries without touching the target.",
            ),
        ],
    },
    {
        "id": "web-security",
        "n": 8,
        "title": "Web application security",
        "level": "intermediate",
        "summary": "OWASP Top 10, injection, XSS, CSRF, SSRF, uploads, API security, JWT, sessions, headers and TLS — "
        "practised in DVWA, Juice Shop and WebGoat.",
        "lessons": ["owasp", "web-inject", "web-api", "headers", "tls"],
        "project": "Find, prove and fix five different OWASP Top 10 issues in the labs; for each, document the request, "
        "impact, CWE and the code-level fix.",
        "quiz": [
            _q(
                "The primary fix for SQL injection is…",
                ["Input length limits", "Parameterised queries", "HTTPS", "A WAF only"],
                1,
                "Parameters keep data separate from SQL code.",
            ),
            _q(
                "Which cookie attribute blocks JavaScript from reading it?",
                ["Secure", "HttpOnly", "SameSite", "Path"],
                1,
                "HttpOnly hides the cookie from document.cookie.",
            ),
            _q(
                "SSRF lets an attacker…",
                ["Run JS in the victim's browser", "Make the server request internal resources", "Guess passwords", "Change DNS records"],
                1,
                "The server becomes the attacker's proxy.",
            ),
            _q(
                "OWASP API #1 risk (changing /orders/101 to /102) is…",
                ["Injection", "Broken object-level authorisation", "Rate limiting", "Logging"],
                1,
                "BOLA: the server doesn't check ownership of the object.",
            ),
            _q(
                "A JWT payload is…",
                ["Encrypted", "Signed but readable", "Hashed", "Compressed only"],
                1,
                "Anyone can base64-decode it; the signature only proves integrity.",
            ),
        ],
    },
    {
        "id": "network-pentest",
        "n": 9,
        "title": "Network penetration testing",
        "level": "advanced",
        "summary": "Scanning strategy, service enumeration, misconfiguration review, Active Directory auditing concepts and "
        "wireless security — exploitation only in isolated labs.",
        "lessons": ["np-scan", "np-services", "np-wireless"],
        "project": "Assess the lab network: discovery, full port scan, service audit, hardening of every weak service and "
        "a retest proving the fixes.",
        "quiz": [
            _q(
                "Why scan UDP selectively (--top-ports)?",
                ["UDP is illegal", "UDP scans are slow and noisy", "UDP has no ports", "Nmap can't scan UDP"],
                1,
                "No handshake means long timeouts per port.",
            ),
            _q(
                "'filtered' in Nmap usually means…",
                ["Port closed", "A firewall drops the probes", "Service crashed", "Host is down"],
                1,
                "No answer either way — something is filtering.",
            ),
            _q(
                "Which SMB setting is a finding?",
                ["SMB signing required", "SMBv1 enabled", "SMB3 encryption", "Port 445 closed"],
                1,
                "SMBv1 is obsolete and exploitable (e.g. EternalBlue).",
            ),
            _q(
                "Kerberoasting targets…",
                ["Wi-Fi handshakes", "Service accounts with weak passwords", "DNS servers", "Printer firmware"],
                1,
                "Service tickets can be cracked offline if the account password is weak.",
            ),
            _q(
                "Deauthentication tests are legal…",
                ["Anywhere", "On public Wi-Fi", "Only on networks you own or are authorised to test", "At night"],
                2,
                "They disrupt users; permission is required.",
            ),
        ],
    },
    {
        "id": "cloud-security",
        "n": 10,
        "title": "Cloud security",
        "level": "intermediate",
        "summary": "Shared responsibility, IAM, misconfiguration, logging, IaC scanning, Docker and Kubernetes security.",
        "lessons": ["cl-cloud", "cl-containers"],
        "project": "Scan a sample Terraform project with checkov and a container image with trivy; fix the top findings and "
        "show the before/after results.",
        "quiz": [
            _q(
                "Under shared responsibility, who secures IAM policies?",
                ["The provider", "The customer", "Nobody", "The ISP"],
                1,
                "Identities and configuration are the customer's job.",
            ),
            _q(
                "Most common cause of cloud breaches?",
                ["Hardware failure", "Misconfiguration", "Solar flares", "DNSSEC"],
                1,
                "Public buckets, open security groups and over-privileged roles.",
            ),
            _q(
                "Which Docker flag should almost never be used?",
                ["--rm", "--privileged", "--read-only", "--cap-drop ALL"],
                1,
                "--privileged removes most container isolation.",
            ),
            _q("A container should run as…", ["root", "a non-root user", "the host admin", "SYSTEM"], 1, "Least privilege."),
            _q(
                "Which tool checks Kubernetes RBAC permissions of the current identity?",
                ["kubectl auth can-i --list", "trivy fs", "nmap -sV", "dig"],
                0,
                "It lists what the identity may do.",
            ),
        ],
    },
    {
        "id": "digital-forensics",
        "n": 11,
        "title": "Digital forensics",
        "level": "advanced",
        "summary": "Evidence handling, chain of custody, disk and memory forensics, malware analysis in isolation and log timelines.",
        "lessons": ["df-forensics", "df-logs", "malware"],
        "project": "Investigate the lab forensics sample: hash, image, timeline, findings and a short incident narrative.",
        "quiz": [
            _q(
                "What should be captured first on a live compromised machine?",
                ["The disk", "Memory and network state", "The printer queue", "Browser bookmarks"],
                1,
                "Volatile data disappears first (order of volatility).",
            ),
            _q(
                "Why hash an evidence image?",
                ["Compress it", "Prove it hasn't changed", "Encrypt it", "Rename it"],
                1,
                "Matching hashes prove integrity.",
            ),
            _q(
                "Windows event 4625 means…",
                ["Successful logon", "Failed logon", "Service installed", "Log cleared"],
                1,
                "4625 = an account failed to log on.",
            ),
            _q(
                "Event 1102 indicates…",
                ["User created", "Audit log cleared", "Firewall off", "Reboot"],
                1,
                "Clearing the security log is a red flag.",
            ),
            _q(
                "Suspected malware should be analysed…",
                ["On your laptop", "In an isolated VM/sandbox", "On the server", "By emailing it"],
                1,
                "Isolation prevents infection and leakage.",
            ),
        ],
    },
    {
        "id": "soc-analyst",
        "n": 12,
        "title": "SOC analyst training",
        "level": "intermediate",
        "summary": "SIEM, alert triage, incident response (NIST 800-61), threat hunting with ATT&CK, phishing and ransomware.",
        "lessons": ["soc-siem", "ir", "hunting", "phishing", "ransomware"],
        "project": "Run an incident from alert to closure in the Incidents module: triage, containment, evidence, root "
        "cause, lessons learned.",
        "quiz": [
            _q(
                "First step of alert triage?",
                ["Reimage the host", "Validate: true or false positive", "Email the CEO", "Disable all users"],
                1,
                "Confirm the alert before acting.",
            ),
            _q(
                "NIST 800-61 phases include…",
                [
                    "Plan, code, test",
                    "Preparation, detection & analysis, containment, eradication, recovery, lessons learned",
                    "Scan, exploit, persist",
                    "Buy, install, forget",
                ],
                1,
                "The incident response lifecycle.",
            ),
            _q(
                "A good detection rule should be mapped to…",
                ["MITRE ATT&CK techniques", "Font sizes", "CPU models", "TLD lists"],
                0,
                "Mapping shows coverage and gaps.",
            ),
            _q(
                "Many failed logins followed by a success from the same IP suggests…",
                ["Normal use", "Successful brute force", "DNS failure", "Disk issue"],
                1,
                "Correlate failures and success.",
            ),
            _q(
                "CISA KEV lists…",
                ["Malware names", "Vulnerabilities known to be exploited", "Phishing domains", "Firewall vendors"],
                1,
                "Prioritise patching KEV entries first.",
            ),
        ],
    },
    {
        "id": "professional-pentest",
        "n": 13,
        "title": "Professional penetration testing",
        "level": "advanced",
        "summary": "Engagement management, reporting, CVSS, CWE, remediation and retest, password and crypto review, and "
        "career preparation.",
        "lessons": ["eh-method", "pp-report", "passwords", "crypto", "interview"],
        "project": "Deliver a complete professional report for a lab engagement: executive summary, methodology, findings "
        "with CVSS vectors, remediation and retest results.",
        "quiz": [
            _q(
                "Who is the executive summary written for?",
                ["Developers", "Business leaders", "Attackers", "Auditors only"],
                1,
                "Plain-language business risk for decision makers.",
            ),
            _q(
                "A complete finding includes…",
                ["Just a title", "Evidence, impact, CVSS, CWE and remediation", "Only a screenshot", "The tester's name"],
                1,
                "Enough detail to reproduce and fix.",
            ),
            _q(
                "After the client fixes findings you should…",
                ["Close the project", "Retest and record the status", "Delete the report", "Publish the findings"],
                1,
                "Retesting proves the fix.",
            ),
            _q(
                "Which belongs in a report?",
                ["Real customer passwords", "Redacted evidence", "Full credit-card numbers", "Private keys"],
                1,
                "Redact sensitive data.",
            ),
            _q(
                "CVSS measures…",
                ["Code quality", "The severity of a vulnerability", "Network speed", "Tester skill"],
                1,
                "Common Vulnerability Scoring System.",
            ),
        ],
    },
]
COURSE_BY_ID = {c["id"]: c for c in COURSES}
PASS_MARK = 80
