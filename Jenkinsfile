pipeline {
    agent { label "node12" }
    options { disableConcurrentBuilds() }
    stages {
        // The job's own SCM step checks out master with tags; no second checkout.
        stage("Publish") {
          // Publish only a version the owner tagged (v<version>) that the
          // registry does not hold yet; any other build of master publishes nothing.
          when {
            expression {
              sh(returnStatus: true, script: '''
                v=$(node -p "require('./package.json').version")
                git rev-parse -q --verify "refs/tags/v$v" > /dev/null || exit 1
                [ -z "$(npm view "$(node -p "require('./package.json').name")@$v" version 2> /dev/null)" ]
              ''') == 0
            }
          }
          steps {
                script{
                        sh "echo email=jenkins@amilabs.pro >> .npmrc"
                        sh "echo always-auth=true >> .npmrc"
                        sh "npm publish"
                    }
                }
          }
        }
}
