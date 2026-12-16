// SPDX-License-Identifier: Apache-2.0
// No shell. Only the embedded, sibling CPython can run application code.
#include <mach-o/dyld.h>
#include <unistd.h>
#include <limits.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
int main(int argc, char **argv) {
    char file[PATH_MAX], exe[PATH_MAX], py[PATH_MAX], start[PATH_MAX];
    uint32_t n=sizeof(file);
    if (_NSGetExecutablePath(file,&n)!=0 || !realpath(file,exe)) return 126;
    char *end=strrchr(exe,'/');
    if(!end) return 126;
    *end=0;
    if (snprintf(py,sizeof(py),"%s/../Resources/python/bin/python3.12",exe)>=(int)sizeof(py) ||
        snprintf(start,sizeof(start),"%s/../Resources/start.py",exe)>=(int)sizeof(start)) return 126;
    char **args=calloc((size_t)argc+7,sizeof(char*));
    if(!args) return 126;
    args[0]=py; args[1]="-I"; args[2]="-B"; args[3]="-X"; args[4]="utf8"; args[5]=start;
    for(int i=1;i<argc;i++) args[5+i]=argv[i];
    umask(0077);
    execv(py,args);
    perror("AST: cannot open embedded Python");
    return 126;
}
