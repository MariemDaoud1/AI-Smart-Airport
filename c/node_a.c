/* node_a.c (É5) : nœud A, vols et files de passagers.

   Écoute les événements injectés en direct (TCP, port 5001, outil bin/inject d'É3) :
     DELAY_EVENT (retard d'un vol), GATE_EVENT (porte en panne ou réparée), QUEUE_EVENT (file de sécurité).
   Interroge le nœud B (IA, port 5002) et envoie les demandes de décision au nœud C (port 5003).

   Tâches temps réel (module rt_tasks.h d'É4) :
     T1 surveillance des vols, périodique 100 ms, D = 100 ms :
        traite les retards et pannes reçus, transmet les pannes au nœud C, déclenche T3
     T2 surveillance des files, périodique 500 ms, D = 500 ms :
        convertit la file en attente de sécurité (6,75 personnes/min, hypothèse du protocole),
        déclenche T3 si l'attente varie d'au moins 1 min
     T3 appel de l'IA, sporadique (inter-arrivée min. 200 ms), D = 200 ms :
        pour chaque vol concerné, un PREDICT_REQ par porte candidate, puis les DECISION_REQ vers C

   ./bin/node_a [risk05] [6vols] [rt]
     risk05 : n'interroge pas le nœud B, risque fixe 0,5 (tant que le modèle n'est pas prêt)
     6vols  : 6 vols au lieu de 3 (expérience « événements doublés »)
     rt     : SCHED_FIFO (lancer avec sudo)
   Démarrer B et C avant A. Ctrl-C : arrêt propre et tableau des temps de réponse. */
#include "rt_tasks.h"
#include <signal.h>
#include <errno.h>
#include <math.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#define PORT_A      5001
#define PORT_B      5002
#define PORT_C      5003
#define NG          3
#define MAXF        6
#define EXCLUDED    9.0     /* risque 9 = porte exclue (protocole) */
#define SEC_RATE    6.75    /* personnes/min au contrôle de sécurité (hypothèse, PROTOCOL.md §5) */
#define QUEUE_INIT  135     /* file du scénario de cadrage : 135 personnes, environ 20 min */
#define SEC_DELTA   1.0     /* variation d'attente (min) qui justifie une réévaluation */
#define RISK_DEFAULT 0.5    /* risque utilisé sans IA (option risk05 ou nœud B injoignable) */
#define INBOX       32

static const char *GN[NG] = {"G12", "G15", "G18"};

/* ---------------- état partagé du nœud A (protégé par sm) ---------------- */
typedef struct { char id[16]; int delay, nconn, left; int dist[NG]; } flight_t;
/* dist[g] = mètres entre la porte GN[g] et la porte de la correspondance (TU812 : B7) */
static const flight_t BASE[] = {
  {"TU702",  5, 10, 90, {300, 200, 400}},
  {"TU703", 15, 20, 45, {500, 700, 350}},
  {"TU701", 22, 38, 55, {620, 760, 480}},
};
static const flight_t EXTRA[] = {                  /* option 6vols : insérés avant TU701 */
  {"TU704", 10, 15, 60, {400, 350, 550}},
  {"TU705", 25, 30, 50, {700, 450, 600}},
  {"TU706",  8, 12, 75, {350, 500, 300}},
};
static flight_t F[MAXF];
static int nf = 0;
static int gate_down[NG];                          /* 1 = hors service */
static int queue_len = QUEUE_INIT;                 /* dernière mesure de la file (capteur) */
static long queue_ev = -1; static int64_t queue_t0 = 0; static int queue_new = 0;
static double sec_wait = QUEUE_INIT / SEC_RATE;    /* attente utilisée par l'IA (min) */
static pthread_mutex_t sm = PTHREAD_MUTEX_INITIALIZER;

static int use_ai = 1;

/* ---------------- boîte de réception : listener -> T1 ---------------- */
typedef struct { int kind; long ev_id; int64_t t0; char name[16]; int value; } event_t;
enum { EV_DELAY, EV_GATE };
static event_t inbox[INBOX]; static int in_head = 0, in_n = 0;
static pthread_mutex_t im = PTHREAD_MUTEX_INITIALIZER;

/* ---------------- travail confié à T3 : T1/T2 -> T3 ---------------- */
typedef struct { long ev_id; int64_t t0; unsigned mask; } work_t;   /* mask : vols à évaluer */
static work_t wq[RT_QUEUE]; static int wq_head = 0, wq_n = 0;
static pthread_mutex_t wm = PTHREAD_MUTEX_INITIALIZER;
static rt_task_t T1, T2, T3;

static void request_eval(long ev_id, int64_t t0, unsigned mask){
  pthread_mutex_lock(&wm);
  int ok = wq_n < RT_QUEUE;
  if (ok) { wq[(wq_head + wq_n) % RT_QUEUE] = (work_t){ ev_id, t0, mask }; wq_n++; }
  pthread_mutex_unlock(&wm);
  if (ok) rt_release(&T3, ev_id);
  else printf("A: T3 saturée, réévaluation de l'événement %ld perdue\n", ev_id);
}

/* ---------------- connexions TCP vers B et C ---------------- */
static int tcp_connect(int port){
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) return -1;
  struct sockaddr_in a; memset(&a, 0, sizeof a);
  a.sin_family = AF_INET; a.sin_port = htons(port);
  inet_pton(AF_INET, "127.0.0.1", &a.sin_addr);
  if (connect(fd, (struct sockaddr *)&a, sizeof a) < 0) { close(fd); return -1; }
  return fd;
}
/* vrai si la connexion est encore ouverte (le pair n'a rien à nous envoyer d'inattendu) */
static int conn_alive(int fd){
  char c;
  ssize_t r = recv(fd, &c, 1, MSG_PEEK | MSG_DONTWAIT);
  return r > 0 || (r < 0 && (errno == EAGAIN || errno == EWOULDBLOCK));
}
/* écrit une ligne complète ; renvoie 0 si tout est parti */
static int write_all(int fd, const char *s, size_t n){
  while (n > 0) {
    ssize_t w = send(fd, s, n, MSG_NOSIGNAL);
    if (w < 0) { if (errno == EINTR) continue; return -1; }
    s += w; n -= (size_t)w;
  }
  return 0;
}
static char *msg_line(cJSON *m){                   /* JSON sur une ligne + '\n' ; libère m */
  char *s = cJSON_PrintUnformatted(m); cJSON_Delete(m);
  size_t n = strlen(s);
  char *l = malloc(n + 2); memcpy(l, s, n); l[n] = '\n'; l[n + 1] = '\0';
  free(s);
  return l;
}

/* Nœud C : une seule connexion, partagée par T1 (pannes) et T3 (décisions) -> mutex */
static int fd_c = -1;
static pthread_mutex_t cm = PTHREAD_MUTEX_INITIALIZER;
static int send_c(cJSON *m){
  char *l = msg_line(m); int ok = 0;
  pthread_mutex_lock(&cm);
  for (int attempt = 0; attempt < 2 && !ok; attempt++) {   /* C redémarré : on se reconnecte une fois */
    if (fd_c >= 0 && !conn_alive(fd_c)) { close(fd_c); fd_c = -1; }
    if (fd_c < 0) fd_c = tcp_connect(PORT_C);
    if (fd_c < 0) break;
    if (write_all(fd_c, l, strlen(l)) == 0) ok = 1;
    else { close(fd_c); fd_c = -1; }
  }
  pthread_mutex_unlock(&cm);
  if (!ok) printf("A: nœud C injoignable (port %d), message perdu : %s", PORT_C, l);
  free(l);
  return ok;
}

/* Nœud B : utilisé seulement par T3 (un seul thread) */
static int fd_b = -1; static FILE *rb = NULL;
static void b_close(void){ if (rb) fclose(rb); else if (fd_b >= 0) close(fd_b); rb = NULL; fd_b = -1; }
static int b_open(void){
  if (fd_b >= 0 && conn_alive(fd_b)) return 1;
  b_close();
  fd_b = tcp_connect(PORT_B);
  if (fd_b < 0) return 0;
  struct timeval tv = { 1, 0 };                    /* B ne répond pas en 1 s : on abandonne */
  setsockopt(fd_b, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  rb = fdopen(fd_b, "r");
  if (!rb) { close(fd_b); fd_b = -1; return 0; }
  return 1;
}
static int msg_id = 1;                             /* numéro des messages envoyés par A (T1 et T3) */
static pthread_mutex_t idm = PTHREAD_MUTEX_INITIALIZER;
static int next_id(void){ pthread_mutex_lock(&idm); int i = msg_id++; pthread_mutex_unlock(&idm); return i; }

/* Demande le risque d'un vol pour une porte. Renvoie le risque, ou -1 si B n'a pas répondu. */
static double predict(const flight_t *f, int g, double sec, long ev_id, double *infer_ms){
  if (!b_open()) return -1;
  int id = next_id(); cJSON *p;
  cJSON *m = msg_new(id, "PREDICT_REQ", "A", now_ns(), &p);
  cJSON_AddStringToObject(p, "flight", f->id);
  cJSON_AddNumberToObject(p, "delay_min", f->delay);
  cJSON_AddNumberToObject(p, "n_connecting", f->nconn);
  cJSON_AddNumberToObject(p, "time_left_min", f->left);
  cJSON_AddNumberToObject(p, "gate_distance_m", f->dist[g]);
  cJSON_AddNumberToObject(p, "security_wait_min", round(sec * 10) / 10);
  cJSON_AddNumberToObject(p, "ev_id", (double)ev_id);
  char *l = msg_line(m);
  log_event("A", ev_id, "predict_req", "%s %s dist=%d", f->id, GN[g], f->dist[g]);
  int sent = write_all(fd_b, l, strlen(l)) == 0;
  free(l);
  char line[1024];
  if (!sent || !fgets(line, sizeof line, rb)) { b_close(); return -1; }
  cJSON *rep = cJSON_Parse(line);
  const char *fl = rep ? pstr(rep, "flight") : NULL;
  if (!rep || mll(rep, "id", -1) != id || !fl || strcmp(fl, f->id)) {   /* réponse inattendue */
    if (rep) cJSON_Delete(rep);
    b_close(); return -1;
  }
  double r = pnum(rep, "risk", -1);
  *infer_ms = pnum(rep, "infer_ms", 0);
  cJSON_Delete(rep);
  return r;
}

/* ---------------- T3 : appel de l'IA puis demandes de décision ---------------- */
static void t3_work(rt_task_t *t, long ev_unused, void *arg){
  (void)t; (void)ev_unused; (void)arg;
  work_t w;
  pthread_mutex_lock(&wm);
  w = wq[wq_head]; wq_head = (wq_head + 1) % RT_QUEUE; wq_n--;
  pthread_mutex_unlock(&wm);

  flight_t fl[MAXF]; int n, down[NG]; double sec;   /* copie cohérente de l'état */
  pthread_mutex_lock(&sm);
  n = nf; memcpy(fl, F, sizeof fl); memcpy(down, gate_down, sizeof down); sec = sec_wait;
  pthread_mutex_unlock(&sm);

  int64_t s = now_ns(); int ninf = 0, fallback = 0;
  double r[MAXF][NG], prio[MAXF];
  for (int i = 0; i < n; i++) {
    prio[i] = EXCLUDED;
    for (int g = 0; g < NG; g++) r[i][g] = EXCLUDED;
    if (!(w.mask & (1u << i))) continue;
    for (int g = 0; g < NG; g++) {
      if (down[g]) continue;                       /* porte hors service : pas candidate */
      double ms = 0, x = use_ai ? predict(&fl[i], g, sec, w.ev_id, &ms) : -1;
      if (x < 0) { x = RISK_DEFAULT; fallback = 1; }
      else { ninf++; printf("A: %s via %s (%d m) risque=%.3f (inférence %.2f ms)\n", fl[i].id, GN[g], fl[i].dist[g], x, ms); }
      r[i][g] = x;
      if (x < prio[i]) prio[i] = x;                /* priorité = meilleur risque atteignable */
    }
    if (prio[i] >= EXCLUDED) prio[i] = 1.0;        /* aucune porte candidate : bus, risque maximal */
  }
  if (fallback)
    printf("A: %s : risque fixe %.1f utilisé\n", use_ai ? "ATTENTION nœud B injoignable" : "mode risk05", RISK_DEFAULT);
  printf("A: ev %ld : %d inférence(s) en %.1f ms, attente sécurité %.1f min\n",
         w.ev_id, ninf, (now_ns() - s) / 1e6, sec);

  for (int i = 0; i < n; i++) {                    /* rafale vers le nœud de décision */
    if (!(w.mask & (1u << i))) continue;
    cJSON *p;
    cJSON *m = msg_new(next_id(), "DECISION_REQ", "A", w.t0, &p);   /* ts_ns = t0 de l'événement */
    cJSON_AddStringToObject(p, "flight", fl[i].id);
    cJSON_AddNumberToObject(p, "risk", round(prio[i] * 1000) / 1000);
    for (int g = 0; g < NG; g++) {
      char key[8]; snprintf(key, sizeof key, "r_%s", GN[g]);
      cJSON_AddNumberToObject(p, key, round(r[i][g] * 1000) / 1000);
    }
    cJSON_AddNumberToObject(p, "ev_id", (double)w.ev_id);
    log_event("A", w.ev_id, "decision_req", "%s risk=%.3f", fl[i].id, prio[i]);
    send_c(m);
  }
}

/* ---------------- T1 : surveillance des vols ---------------- */
static unsigned all_flights(void){ return (1u << nf) - 1; }
static int flight_index(const char *id){
  for (int i = 0; i < nf; i++) if (!strcmp(F[i].id, id)) return i;
  return -1;
}
static void t1_work(rt_task_t *t, long k, void *arg){
  (void)k; (void)arg;
  for (;;) {
    event_t e;
    pthread_mutex_lock(&im);
    if (in_n == 0) { pthread_mutex_unlock(&im); break; }
    e = inbox[in_head]; in_head = (in_head + 1) % INBOX; in_n--;
    pthread_mutex_unlock(&im);

    if (e.kind == EV_DELAY) {
      pthread_mutex_lock(&sm);
      int i = flight_index(e.name);
      if (i >= 0) F[i].delay = e.value;            /* nouveau retard total */
      pthread_mutex_unlock(&sm);
      if (i < 0) { printf("A: T1 : vol %s inconnu, événement ignoré\n", e.name); continue; }
      printf("A: T1 : %s retardé de %d min -> réévaluation de ce vol\n", e.name, e.value);
      request_eval(e.ev_id, e.t0, 1u << i);
    } else {                                       /* EV_GATE : value = 1 panne, 0 réparation */
      int g = -1;
      for (int j = 0; j < NG; j++) if (!strcmp(GN[j], e.name)) g = j;
      if (g < 0) continue;
      pthread_mutex_lock(&sm);
      gate_down[g] = e.value;
      pthread_mutex_unlock(&sm);
      cJSON *p;                                    /* la table des portes appartient au nœud C */
      cJSON *m = msg_new(next_id(), e.value ? "GATE_DOWN" : "GATE_UP", "A", e.t0, &p);
      cJSON_AddStringToObject(p, "gate", e.name);
      cJSON_AddNumberToObject(p, "ev_id", (double)e.ev_id);
      send_c(m);
      printf("A: T1 : porte %s %s -> réévaluation de tous les vols\n", e.name, e.value ? "hors service" : "réparée");
      request_eval(e.ev_id, e.t0, all_flights());
    }
  }
  busy_ms(t->C);                                   /* surveillance des vols (calcul simulé, C du tableau) */
}

/* ---------------- T2 : surveillance de la file de sécurité ---------------- */
static void t2_work(rt_task_t *t, long k, void *arg){
  (void)k; (void)arg;
  long ev = -1; int64_t t0 = 0; int len = 0, trigger = 0; double old = 0, now_wait = 0;
  pthread_mutex_lock(&sm);
  if (queue_new) {
    queue_new = 0; len = queue_len; ev = queue_ev; t0 = queue_t0;
    old = sec_wait; now_wait = len / SEC_RATE;
    if (fabs(now_wait - old) >= SEC_DELTA) { sec_wait = now_wait; trigger = 1; }
  }
  pthread_mutex_unlock(&sm);
  if (ev >= 0) {
    printf("A: T2 : file de %d personnes -> attente %.1f min (avant %.1f min)%s\n", len, now_wait, old,
           trigger ? " -> réévaluation de tous les vols" : ", variation < 1 min : pas de réévaluation");
    if (trigger) request_eval(ev, t0, all_flights());
  }
  busy_ms(t->C);                                   /* surveillance des files (calcul simulé, C du tableau) */
}

/* ---------------- réception des événements injectés (port 5001) ---------------- */
static void *client(void *arg){
  FILE *f = fdopen((int)(intptr_t)arg, "r");
  if (!f) { close((int)(intptr_t)arg); return NULL; }
  char line[1024];
  while (fgets(line, sizeof line, f)) {
    cJSON *m = cJSON_Parse(line);
    if (!m) { printf("A: message JSON invalide ignoré\n"); continue; }
    const char *type = mstr(m, "type");
    event_t e; memset(&e, 0, sizeof e);
    e.ev_id = (long)mll(m, "id", 0); e.t0 = mll(m, "ts_ns", now_ns());
    int push = 0;
    if (type && !strcmp(type, "DELAY_EVENT")) {
      const char *fl = pstr(m, "flight");
      if (fl) {
        e.kind = EV_DELAY; snprintf(e.name, sizeof e.name, "%s", fl);
        e.value = (int)pnum(m, "delay_min", 0); push = 1;
        log_event("A", e.ev_id, "recv", "DELAY_EVENT %s %d", e.name, e.value);
      }
    } else if (type && !strcmp(type, "GATE_EVENT")) {
      const char *g = pstr(m, "gate"), *st = pstr(m, "state");
      if (g && st && (!strcmp(st, "down") || !strcmp(st, "up"))) {
        e.kind = EV_GATE; snprintf(e.name, sizeof e.name, "%s", g);
        e.value = !strcmp(st, "down"); push = 1;
        log_event("A", e.ev_id, "recv", "GATE_EVENT %s %s", g, st);
      }
    } else if (type && !strcmp(type, "QUEUE_EVENT")) {
      int len = (int)pnum(m, "queue_len", -1);
      if (len >= 0) {
        pthread_mutex_lock(&sm);                   /* mesure de la file : lue par T2 */
        queue_len = len; queue_ev = e.ev_id; queue_t0 = e.t0; queue_new = 1;
        pthread_mutex_unlock(&sm);
        log_event("A", e.ev_id, "recv", "QUEUE_EVENT %d", len);
        printf("A: événement reçu : file de sécurité = %d personnes\n", len);
      }
    }
    if (push) {
      printf("A: événement reçu : %s %s %d\n", type, e.name, e.value);
      pthread_mutex_lock(&im);
      if (in_n < INBOX) { inbox[(in_head + in_n) % INBOX] = e; in_n++; }
      else printf("A: boîte de réception pleine, événement %ld perdu\n", e.ev_id);
      pthread_mutex_unlock(&im);
    }
    cJSON_Delete(m);
  }
  fclose(f);
  return NULL;
}

/* ---------------- arrêt propre (Ctrl-C) ---------------- */
static volatile sig_atomic_t stop_req = 0;
static int listen_fd = -1;
static void on_signal(int s){ (void)s; stop_req = 1; if (listen_fd >= 0) shutdown(listen_fd, SHUT_RDWR); }

int main(int argc, char **argv){
  int rt = 0, six = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "risk05")) use_ai = 0;
    else if (!strcmp(argv[i], "6vols")) six = 1;
    else if (!strcmp(argv[i], "rt")) rt = 1;
    else { fprintf(stderr, "Utilisation : ./bin/node_a [risk05] [6vols] [rt]\n"); return 2; }
  }
  /* table des vols : TU702, TU703, (TU704 à TU706), TU701 en dernier = pire cas pour l'ordre fixe */
  F[nf++] = BASE[0]; F[nf++] = BASE[1];
  if (six) for (int i = 0; i < 3; i++) F[nf++] = EXTRA[i];
  F[nf++] = BASE[2];

  setvbuf(stdout, NULL, _IOLBF, 0);
  signal(SIGPIPE, SIG_IGN);
  struct sigaction sa; memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_signal;                       /* sans SA_RESTART : accept() est interrompu */
  sigaction(SIGINT, &sa, NULL); sigaction(SIGTERM, &sa, NULL);

  listen_fd = socket(AF_INET, SOCK_STREAM, 0);
  int one = 1;
  setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
  struct sockaddr_in a; memset(&a, 0, sizeof a);
  a.sin_family = AF_INET; a.sin_port = htons(PORT_A); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(listen_fd, (struct sockaddr *)&a, sizeof a) < 0 || listen(listen_fd, 8) < 0) {
    perror("bind"); fprintf(stderr, "Le port %d est déjà pris : pkill node_a (ou fake_node_a.py)\n", PORT_A); return 1;
  }

  pthread_mutex_lock(&cm); fd_c = tcp_connect(PORT_C); pthread_mutex_unlock(&cm);
  if (fd_c < 0) printf("A: ATTENTION nœud C injoignable (port %d) : lancez ./bin/node_c d'abord\n", PORT_C);
  if (use_ai && !b_open()) printf("A: ATTENTION nœud B injoignable (port %d) : risque fixe %.1f tant qu'il ne répond pas\n", PORT_B, RISK_DEFAULT);

  T1 = (rt_task_t){ .name = "T1_vols", .node = "A", .kind = RT_PERIODIC, .P = 100, .C = 15, .D = 100,
                    .prio = 80, .critical = true, .fn = t1_work };
  T2 = (rt_task_t){ .name = "T2_files", .node = "A", .kind = RT_PERIODIC, .P = 500, .C = 30, .D = 500,
                    .prio = 70, .fn = t2_work };
  T3 = (rt_task_t){ .name = "T3_appel_IA", .node = "A", .kind = RT_SPORADIC, .P = 200, .C = 80, .D = 200,
                    .prio = 75, .verbose = true, .fn = t3_work };
  if (rt_alert_start("A", rt) || rt_start(&T1, rt) || rt_start(&T2, rt) || rt_start(&T3, rt)) return 1;

  printf("Nœud A (vols) sur :%d, %d vols, IA %s, file %d personnes = %.1f min, %s\n", PORT_A, nf,
         use_ai ? "nœud B" : "désactivée (risque 0,5)", QUEUE_INIT, QUEUE_INIT / SEC_RATE,
         rt ? "SCHED_FIFO" : "ordonnanceur normal");
  printf("En attente d'événements : ./bin/inject delay TU701 25 | gate G12 down | queue 150\n");

  while (!stop_req) {
    int c = accept(listen_fd, NULL, NULL);
    if (c < 0) { if (errno == EINTR || stop_req) continue; perror("accept"); continue; }
    pthread_t th;
    if (pthread_create(&th, NULL, client, (void *)(intptr_t)c) == 0) pthread_detach(th);
    else close(c);
  }

  rt_stop(&T1); rt_stop(&T2); rt_stop(&T3); rt_alert_stop();
  printf("\n");
  rt_task_t *all[] = { &T1, &T2, &T3, &RT_ALERT };
  rt_report(all, 4, stdout);
  fflush(stdout);
  _exit(0);   /* pas exit() : il peut bloquer si un thread client est encore dans fgets() */
}
