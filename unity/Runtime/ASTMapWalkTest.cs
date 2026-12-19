// Optional playtest player supplied by AST source. This file is never read from a map packet.
using UnityEngine;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Bcm98.Ast.UnityBridge
{
    [RequireComponent(typeof(CharacterController))]
    public sealed class ASTMapWalkTest : MonoBehaviour
    {
        [SerializeField] private Camera playCamera;
        [SerializeField] private Vector3 start, goal;
        [SerializeField] private float speed = 5, jumpSpeed = 5, gravity = 18, eyeHeight = 1.65f, startYaw;
        private CharacterController controller;
        private float verticalVelocity, yaw;
        private bool reached;

        public void Configure(Camera view, Vector3 feet, Vector3 destination, Vector3 focus,
            float moveSpeed, float jump, float downwardAcceleration, float eye)
        {
            playCamera = view; start = feet; goal = destination;
            speed = moveSpeed; jumpSpeed = jump; gravity = downwardAcceleration; eyeHeight = eye;
            var forward = focus - feet;
            startYaw = Mathf.Atan2(forward.x, forward.z) * Mathf.Rad2Deg;
            controller = GetComponent<CharacterController>();
            controller.radius = .32f;
            controller.height = Mathf.Max(1.80f, eyeHeight + .14f);
            controller.center = new Vector3(0, controller.height * .5f, 0);
            controller.skinWidth = .04f;
            controller.minMoveDistance = 0;
            controller.slopeLimit = 50;
            // The exported test deck rises about .35 m from its dry approaches.
            controller.stepOffset = .44f;
            ResetPlayer();
            UpdateCamera();
        }

        private void Awake()
        {
            controller = GetComponent<CharacterController>();
            ResetPlayer();
        }

        private void ResetPlayer()
        {
            controller.enabled = false;
            transform.position = start + Vector3.up * .08f;
            controller.enabled = true;
            verticalVelocity = 0; reached = false; yaw = startYaw;
        }

        private void Update()
        {
            float h = 0, v = 0, turn = 0, mouseTurn = 0;
            bool jump = false, reset = false;
#if ENABLE_INPUT_SYSTEM
            var keys = Keyboard.current;
            if (keys != null)
            {
                h = ((keys.dKey.isPressed || keys.rightArrowKey.isPressed) ? 1 : 0) -
                    ((keys.aKey.isPressed || keys.leftArrowKey.isPressed) ? 1 : 0);
                v = ((keys.wKey.isPressed || keys.upArrowKey.isPressed) ? 1 : 0) -
                    ((keys.sKey.isPressed || keys.downArrowKey.isPressed) ? 1 : 0);
                turn = (keys.eKey.isPressed ? 1 : 0) - (keys.qKey.isPressed ? 1 : 0);
                jump = keys.spaceKey.wasPressedThisFrame;
                reset = keys.rKey.wasPressedThisFrame;
            }
            var mouse = Mouse.current;
            if (mouse != null && mouse.rightButton.isPressed) mouseTurn = mouse.delta.ReadValue().x * .22f;
#elif ENABLE_LEGACY_INPUT_MANAGER
            h = (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1 : 0)
                - (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1 : 0);
            v = (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1 : 0)
                - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1 : 0);
            turn = (Input.GetKey(KeyCode.E) ? 1 : 0) - (Input.GetKey(KeyCode.Q) ? 1 : 0);
            jump = Input.GetKeyDown(KeyCode.Space);
            reset = Input.GetKeyDown(KeyCode.R);
#endif
            if (reset || transform.position.y < Mathf.Min(start.y, goal.y) - 50)
            {
                ResetPlayer(); return;
            }

            float dt = Mathf.Min(.05f, Time.deltaTime);
            yaw += turn * 110 * dt + Mathf.Clamp(mouseTurn, -45, 45);
            var heading = Quaternion.Euler(0, yaw, 0);
            bool grounded = controller.isGrounded;
            if (grounded && verticalVelocity <= 0) verticalVelocity = jump ? jumpSpeed : -2f;
            verticalVelocity = Mathf.Max(-35, verticalVelocity - gravity * dt);
            controller.stepOffset = grounded && verticalVelocity <= 0 ? .44f : 0f;
            var planar = heading * Vector3.ClampMagnitude(new Vector3(h, 0, v), 1f) * speed;
            CollisionFlags hit = controller.Move((planar + Vector3.up * verticalVelocity) * dt);
            if ((hit & CollisionFlags.Above) != 0 && verticalVelocity > 0) verticalVelocity = 0;

            var delta = goal - transform.position;
            if (delta.x * delta.x + delta.z * delta.z < 2.25f && Mathf.Abs(delta.y) < 1.3f) reached = true;
        }

        private void LateUpdate() => UpdateCamera();

        private void UpdateCamera()
        {
            if (playCamera == null) return;
            var pivot = transform.position + Vector3.up * eyeHeight;
            var offset = Quaternion.Euler(0, yaw, 0) * new Vector3(0, 1.45f, -3.5f);
            var p = pivot + offset;
            if (Application.isPlaying && Physics.Linecast(pivot, p, out RaycastHit hit, ~0, QueryTriggerInteraction.Ignore)
                && hit.collider != controller)
                p = hit.point - offset.normalized * .13f;
            if ((pivot - p).sqrMagnitude < .001f) p = pivot + offset;
            playCamera.transform.SetPositionAndRotation(p, Quaternion.LookRotation(pivot - p, Vector3.up));
        }

        private void OnGUI()
        {
            const string controls = "WASD / arrows: move    Q/E: camera    Space: jump    R: reset";
            var remaining = goal - transform.position; remaining.y = 0;
            string info = reached ? "Goal reached." : "Goal: " + Mathf.RoundToInt(remaining.magnitude) + " m away. (Grid route is not NavMesh.)";
            GUI.Box(new Rect(12, 12, Mathf.Max(50, Mathf.Min(565, Screen.width - 24)), 50), controls + "\n" + info);
        }
    }
}
